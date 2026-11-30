import { getConfig } from '@/config/environment'
import { LOGO_PATH_PREFIX, parseBrandingConfig, type BrandingConfig } from '@/config/branding'

/**
 * The brand a report prints: the installation's own, or the Dethernety brand when it has none. The logo is inlined, so
 * the report stays one self-contained file.
 */
export interface Brand {
  name: string
  url?: string
  footer?: string
  logo?: { dataUri: string; width: number; height: number }
}

export interface BrandDeps {
  /** A development build reads its config from the VITE_ variables, so it reads /config's branding itself. */
  dev: boolean
  config: () => Promise<{ graphqlUrl: string; branding?: BrandingConfig | null }>
  fetch: typeof fetch
}

const LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const LOGO_MAX_BYTES = 256 * 1024
const LOGO_MAX_SIDE = 2048

/** The brand of an installation that has none of its own; its logo is the app bar's, served beside the page. */
const DEFAULT_BRAND = { name: 'dethernety', url: 'https://dether.net' }
const DEFAULT_LOGO_PATH = 'img/DT.png'
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG_ONLY = new Set(['image/png'])

function base64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

async function brandingFrom(deps: BrandDeps): Promise<{ branding: BrandingConfig | null; api: string }> {
  const config = await deps.config()
  if (!deps.dev) return { branding: config.branding ?? null, api: config.graphqlUrl }
  const response = await deps.fetch('/config')
  // Unread is not unbranded: the installation may have a brand of its own.
  if (!response.ok) throw new Error(`/config answered ${response.status}`)
  const body = (await response.json()) as { branding?: unknown }
  return { branding: parseBrandingConfig(body?.branding), api: config.graphqlUrl }
}

/** The logo as a data URI, fetched from the API server by its hashed path; null when it cannot be had. */
async function logoDataUri(deps: BrandDeps, branding: BrandingConfig, api: string): Promise<string | null> {
  if (!branding.logoUrl) return null
  const base = new URL(api, globalThis.location?.href)
  const url = new URL(branding.logoUrl, base)
  if (url.origin !== base.origin || !url.pathname.startsWith(LOGO_PATH_PREFIX)) return null
  // No redirect: the bytes must come from the path checked above.
  const image = await fetchLogo(deps, url.href, LOGO_TYPES)
  return image && `data:${image.type};base64,${base64(image.bytes)}`
}

/** A logo's type and bytes, fetched without following a redirect; null when not of `types`, empty or over 256 KiB. */
async function fetchLogo(
  deps: BrandDeps,
  href: string,
  types: ReadonlySet<string>,
): Promise<{ type: string; bytes: Uint8Array } | null> {
  const response = await deps.fetch(href, { redirect: 'error' })
  if (!response.ok) return null
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!types.has(type)) return null
  if (Number(response.headers.get('content-length') ?? 0) > LOGO_MAX_BYTES) return null
  const bytes = await readCapped(response, LOGO_MAX_BYTES)
  if (!bytes || bytes.length === 0) return null
  return { type, bytes }
}

/**
 * A PNG's size from its header: the signature, then the IHDR chunk with the width and height. Null when the bytes are
 * not a PNG, or a side is 0 or over 2048 px. Exported for the test that checks the shipped default logo.
 */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((byte, i) => bytes[i] !== byte)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || width > LOGO_MAX_SIDE || height > LOGO_MAX_SIDE) return null
  return { width, height }
}

/** The default brand, with its logo when the logo can be had and passes the checks an installation's logo does. */
async function defaultBrand(deps: BrandDeps): Promise<Brand> {
  const brand: Brand = { ...DEFAULT_BRAND }
  try {
    // BASE_URL is absolute ('/' unless VITE_BASE_PATH sets a path); a relative base would resolve against the page.
    const url = new URL(`${import.meta.env.BASE_URL}${DEFAULT_LOGO_PATH}`, globalThis.location?.href)
    const image = await fetchLogo(deps, url.href, PNG_ONLY)
    const size = image && pngSize(image.bytes)
    if (image && size) brand.logo = Object.freeze({ dataUri: `data:image/png;base64,${base64(image.bytes)}`, ...size })
  } catch {
    // A logo that cannot be fetched, or no page location to resolve its path against, leaves the brand without one.
  }
  return Object.freeze(brand)
}

/** The body, read no further than `max` bytes; null when it is longer. */
async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    return bytes.length > max ? null : bytes
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

async function loadBrand(deps: BrandDeps): Promise<Brand> {
  const { branding, api } = await brandingFrom(deps)
  // Read, and no brand of its own: the default. The installation's brand replaces it whole, logo and all.
  if (!branding) return defaultBrand(deps)
  const brand: Brand = { name: branding.name }
  if (branding.url) brand.url = branding.url
  if (branding.footer) brand.footer = branding.footer
  try {
    const dataUri = await logoDataUri(deps, branding, api)
    if (dataUri && branding.logoWidth && branding.logoHeight) {
      brand.logo = Object.freeze({ dataUri, width: branding.logoWidth, height: branding.logoHeight })
    }
  } catch {
    // A logo that cannot be fetched leaves the brand without one.
  }
  // Every module gets this one object: frozen, so none can change what another prints.
  return Object.freeze(brand)
}

/**
 * The brand, read once per page load: the first call starts the fetch, and every later call resolves from it, so the
 * download a report makes on a click is not delayed by it. The installation's brand, or the Dethernety brand when it
 * has none. A config that cannot be read gives null, an unbranded report, never an error: the installation may have a
 * brand of its own, and the default must not stand in for it.
 */
export function createBrandSource(deps: BrandDeps): () => Promise<Brand | null> {
  let pending: Promise<Brand | null> | null = null
  return () => {
    pending ??= loadBrand(deps).catch(() => null)
    return pending
  }
}

export const defaultBrandDeps: BrandDeps = {
  dev: import.meta.env.DEV,
  config: getConfig,
  fetch: (...args) => globalThis.fetch(...args),
}
