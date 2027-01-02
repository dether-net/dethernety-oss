// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { EDITOR_WINDOW, openEditorWindow } from '../editorWindow'

const HERE = 'http://localhost:3000/analysisresults?id=a1'
const LINK = '/dataflow?id=m1&element=web&tab=attributes'

/** A window as `window.open` gives it: on `href`, with the copy of this tab's session storage a new one starts with. */
function fakeWindow(href: string | null) {
  const visited: string[] = []
  const calls: string[] = []
  const location = {
    get href() {
      if (href === null) throw new DOMException('another origin', 'SecurityError')
      return visited.at(-1) ?? href
    },
    set href(to: string) {
      calls.push('go')
      visited.push(to)
    },
  }
  return { visited, calls, location, focus: () => calls.push('focus'), sessionStorage: { clear: vi.fn() } }
}

afterEach(() => {
  vi.restoreAllMocks()
  window.name = ''
})

const open = (target: unknown) => {
  (window as any).happyDOM?.setURL(HERE)
  return vi.spyOn(window, 'open').mockReturnValue(target as Window)
}

describe('the editor window', () => {
  it('opens once by its name, without this tab’s sign-in, and then goes to the editor', () => {
    const target = fakeWindow('about:blank')
    const spy = open(target)
    expect(openEditorWindow(LINK)).toBe(true)
    expect(spy).toHaveBeenCalledWith('', EDITOR_WINDOW)
    expect(target.sessionStorage.clear).toHaveBeenCalledTimes(1)
    expect(target.visited).toEqual([`http://localhost:3000${LINK}`])
  })

  it('is brought to the front on its next element, and keeps its own sign-in', () => {
    const target = fakeWindow('http://localhost:3000/dataflow?id=m1&element=db')
    open(target)
    expect(openEditorWindow(LINK)).toBe(true)
    expect(target.sessionStorage.clear).not.toHaveBeenCalled()
    // in front first: the browser asks there about what is not saved
    expect(target.calls).toEqual(['focus', 'go'])
  })

  it('is sent on also from a page of another origin, such as the sign-in', () => {
    const target = fakeWindow(null)
    open(target)
    expect(openEditorWindow(LINK)).toBe(true)
    expect(target.visited).toHaveLength(1)
    expect(target.sessionStorage.clear).not.toHaveBeenCalled()
  })

  it('leaves another page that somebody went on to in that window, and opens a new one', () => {
    const used = Object.assign(fakeWindow('http://localhost:3000/analysisresults?id=a2'), { name: EDITOR_WINDOW })
    const fresh = fakeWindow('about:blank')
    const spy = open(used).mockReturnValueOnce(used as unknown as Window).mockReturnValueOnce(fresh as unknown as Window)
    expect(openEditorWindow(LINK)).toBe(true)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(used.visited).toEqual([])
    expect(used.name).toBe('')
    expect(fresh.visited).toEqual([`http://localhost:3000${LINK}`])
    expect(fresh.sessionStorage.clear).toHaveBeenCalledTimes(1)
  })

  it.each(['', 'login', 'auth/callback?code=1'])('is sent on from “/%s”, which stands on the way to the editor', page => {
    const target = fakeWindow(`http://localhost:3000/${page}`)
    const spy = open(target)
    expect(openEditorWindow(LINK)).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(target.visited).toHaveLength(1)
  })

  it('never replaces the page that asks, when that stands in the editor window itself', () => {
    window.name = EDITOR_WINDOW
    const spy = open(fakeWindow('about:blank'))
    openEditorWindow(LINK)
    expect(window.name).toBe('')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('says so when the browser lets no window open', () => {
    open(null)
    expect(openEditorWindow(LINK)).toBe(false)
  })
})
