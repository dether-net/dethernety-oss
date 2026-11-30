import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// The file the default brand fetches, as dt-ui ships it.
import shippedLogo from '../../../public/img/DT.png?inline'

// The config module reads the environment when it loads; the brand source is given its config directly here.
vi.mock('@/config/environment', () => ({ getConfig: vi.fn() }))

import { createBrandSource, pngSize, type BrandDeps } from '../brand'

const HASH = 'ab'.repeat(32)
const LOGO_PATH = `/branding/logo/${HASH}`
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const PAGE = 'https://app.example.com/models/1'
const DEFAULT_LOGO = 'https://app.example.com/img/DT.png'

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(12 + data.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i)
  bytes.set(data, 8)
  view.setUint32(8 + data.length, crc32(bytes.subarray(4, 8 + data.length)))
  return bytes
}

/** A PNG's header as an encoder writes it: the signature, the IHDR chunk (8-bit RGBA) with its CRC, then IEND. */
function png(width: number, height: number, { type = 'IHDR' } = {}): Uint8Array<ArrayBuffer> {
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk(type, ihdr), chunk('IEND', new Uint8Array(0))]
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  parts.reduce((offset, part) => (bytes.set(part, offset), offset + part.length), 0)
  return bytes
}

const MARK = png(64, 80)
const dataUri = (bytes: Uint8Array) => `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`

function logoResponse(type = 'image/png', bytes = PNG, status = 200) {
  return new Response(bytes, { status, headers: { 'content-type': type } })
}

function deps(over: Partial<BrandDeps> & { branding?: unknown } = {}) {
  const fetch = vi.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href === '/config') return new Response(JSON.stringify({ branding: over.branding ?? null }), { status: 200 })
    if (href === DEFAULT_LOGO) return logoResponse('image/png', MARK)
    return logoResponse()
  }) as unknown as typeof globalThis.fetch & ReturnType<typeof vi.fn>
  const d: BrandDeps = {
    dev: false,
    config: async () => ({
      graphqlUrl: 'https://api.example.com/graphql',
      branding: (over.branding as never) ?? null,
    }),
    fetch,
    ...over,
  }
  return { d, fetch: (over.fetch ?? fetch) as ReturnType<typeof vi.fn> }
}

/** Deps whose default logo is answered by `respond`. */
function defaultLogoDeps(respond: () => Promise<Response>) {
  return deps({ fetch: vi.fn(respond) as never })
}

const BRANDING = { name: 'Example', url: 'https://example.com/', footer: 'Confidential', logoUrl: LOGO_PATH, logoWidth: 320, logoHeight: 80 }
const DEFAULT = { name: 'dethernety', url: 'https://dether.net' }

beforeEach(() => {
  vi.stubGlobal('location', { href: PAGE })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the brand source', () => {
  it('is the Dethernety brand, with the logo served beside the page, when the installation has none', async () => {
    const { d, fetch } = deps()
    const brand = await createBrandSource(d)()
    expect(brand).toEqual({ ...DEFAULT, logo: { dataUri: dataUri(MARK), width: 64, height: 80 } })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(DEFAULT_LOGO, { redirect: 'error' })
    expect(Object.isFrozen(brand)).toBe(true)
    expect(Object.isFrozen(brand?.logo)).toBe(true)
  })

  it('keeps the default without its logo when the logo cannot be fetched', async () => {
    const { d } = defaultLogoDeps(async () => {
      throw new Error('offline')
    })
    expect(await createBrandSource(d)()).toEqual(DEFAULT)
    for (const response of [logoResponse('image/png', MARK, 404), logoResponse('image/png', new Uint8Array(0))]) {
      const { d } = defaultLogoDeps(async () => response)
      expect(await createBrandSource(d)()).toEqual(DEFAULT)
    }
  })

  it('keeps the default without its logo when the page has no location to resolve it against', async () => {
    vi.unstubAllGlobals()
    const { d, fetch } = deps()
    expect(await createBrandSource(d)()).toEqual(DEFAULT)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('takes the default logo as a PNG only', async () => {
    for (const type of ['image/jpeg', 'image/webp', 'image/svg+xml', 'text/html']) {
      const { d } = defaultLogoDeps(async () => logoResponse(type, MARK))
      expect(await createBrandSource(d)()).toEqual(DEFAULT)
    }
  })

  it('refuses a default logo over 256 KiB, by its declared length or by what it sends', async () => {
    const big = new Uint8Array(256 * 1024 + 1)
    big.set(MARK)
    const declared = async () => new Response(MARK, { headers: { 'content-type': 'image/png', 'content-length': String(big.length) } })
    const sent = async () => logoResponse('image/png', big)
    for (const respond of [declared, sent]) {
      const { d } = defaultLogoDeps(respond)
      expect(await createBrandSource(d)()).toEqual(DEFAULT)
    }
  })

  it('refuses a default logo that is not a PNG by its header, or is empty or over 2048 px on a side', async () => {
    const notPng = new Uint8Array(MARK)
    notPng[1] = 0x51
    for (const bytes of [notPng, png(64, 80, { type: 'IHDx' }), png(0, 80), png(64, 0), png(2049, 80), png(64, 2049), MARK.subarray(0, 20)]) {
      const { d } = defaultLogoDeps(async () => logoResponse('image/png', bytes))
      expect(await createBrandSource(d)()).toEqual(DEFAULT)
    }
    expect(pngSize(png(2048, 2048))).toEqual({ width: 2048, height: 2048 })
  })

  it('ships a default logo that passes the checks', () => {
    expect(shippedLogo).toMatch(/^data:image\/png;base64,/)
    const bytes = Uint8Array.from(atob(shippedLogo.split(',')[1]), (c) => c.charCodeAt(0))
    expect(bytes.length).toBeGreaterThan(0)
    expect(bytes.length).toBeLessThanOrEqual(256 * 1024)
    expect(pngSize(bytes)).not.toBeNull()
  })

  it('inlines a valid logo as a data URI, fetched against the API base, and never fetches the default', async () => {
    const { d, fetch } = deps({ branding: BRANDING })
    const brand = await createBrandSource(d)()
    expect(brand).toEqual({
      name: 'Example',
      url: 'https://example.com/',
      footer: 'Confidential',
      logo: { dataUri: `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`, width: 320, height: 80 },
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(`https://api.example.com${LOGO_PATH}`, { redirect: 'error' })
    expect(Object.isFrozen(brand)).toBe(true)
  })

  it('replaces the default whole: an installation brand without a logo fetches nothing and prints no logo', async () => {
    const { d, fetch } = deps({ branding: { name: 'Example', url: 'https://example.com/' } })
    expect(await createBrandSource(d)()).toEqual({ name: 'Example', url: 'https://example.com/' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses a logo over 256 KiB, by its declared length or by what it sends', async () => {
    const big = new Uint8Array(256 * 1024 + 1)
    const declared = vi.fn(async () => new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(big.length) } }))
    const sent = vi.fn(async () => logoResponse('image/png', big))
    for (const fetch of [declared, sent]) {
      const { d } = deps({ branding: BRANDING, fetch: fetch as never })
      expect((await createBrandSource(d)())?.logo).toBeUndefined()
    }
  })

  it('keeps the brand without its logo when the logo cannot be had, and does not fall back to the default', async () => {
    for (const response of [logoResponse('image/png', PNG, 404), logoResponse('image/svg+xml'), logoResponse('image/png', new Uint8Array(0))]) {
      const failing = vi.fn(async () => response)
      const { d } = deps({ branding: BRANDING, fetch: failing as never })
      expect(await createBrandSource(d)()).toEqual({ name: 'Example', url: 'https://example.com/', footer: 'Confidential' })
      expect(failing).toHaveBeenCalledTimes(1)
    }
    const throwing = vi.fn(async () => {
      throw new Error('offline')
    })
    const { d } = deps({ branding: BRANDING, fetch: throwing as never })
    expect((await createBrandSource(d)())?.logo).toBeUndefined()
  })

  it('reads the brand once per page load', async () => {
    const { d, fetch } = deps({ branding: BRANDING })
    const brand = createBrandSource(d)
    const [a, b] = await Promise.all([brand(), brand()])
    await brand()
    expect(a).toBe(b)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('in a development build, reads the branding from /config while the rest of the config stays its own', async () => {
    const config = vi.fn(async () => ({ graphqlUrl: 'http://localhost:3003/graphql', branding: null }))
    const { d, fetch } = deps({ dev: true, branding: BRANDING, config })
    const brand = await createBrandSource(d)()
    expect(fetch).toHaveBeenCalledWith('/config')
    expect(fetch).toHaveBeenCalledWith(`http://localhost:3003${LOGO_PATH}`, { redirect: 'error' })
    expect(brand?.name).toBe('Example')
    expect(brand?.logo?.width).toBe(320)
  })

  it('in a development build, is the default when /config carries no brand', async () => {
    const { d } = deps({ dev: true })
    expect((await createBrandSource(d)())?.name).toBe('dethernety')
  })

  it('in a development build, is null when /config answers with an error, without fetching the default logo', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 502 }))
    const { d } = deps({ dev: true, fetch: fetch as never })
    expect(await createBrandSource(d)()).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('/config')
  })

  it('in a development build, is null when /config cannot be fetched at all', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('offline')
    })
    const { d } = deps({ dev: true, fetch: fetch as never })
    expect(await createBrandSource(d)()).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('never fails: a config that cannot be read gives null, an unbranded report, not the default', async () => {
    const { d, fetch } = deps({ config: async () => { throw new Error('no config') } })
    expect(await createBrandSource(d)()).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
})
