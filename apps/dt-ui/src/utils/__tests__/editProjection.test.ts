import { describe, it, expect } from 'vitest'
import { reactive, isReactive } from 'vue'
import { DtUtils } from '@dethernety/dt-core'
import { editPaths, mergeEdit, projectEdit } from '../editProjection'

/**
 * The three properties that make a projection safe, each with the case that motivates it.
 *
 * Every one of these is a real edit the canvas produces, not a hypothetical: a cleared zone, an
 * un-marked crown jewel, a node dragged to the root boundary, a conduit list, a drag.
 */

describe('editPaths — an array is a leaf', () => {
  it('names the list, never a position inside it', () => {
    // The merge that produced the element replaces arrays wholesale rather than merging them
    // element-wise. Descending here would name `data.conduits.0.justification` and rebuild a
    // one-element list from a list that has three.
    expect(editPaths({ data: { conduits: [{ peerId: 'p1', justification: 'edited' }] } }))
      .toEqual([['data', 'conduits']])
  })

  it('names an empty list, which is how a list is cleared', () => {
    expect(editPaths({ data: { controls: [] } })).toEqual([['data', 'controls']])
  })
})

describe('editPaths — presence is the test, not truth', () => {
  it.each([
    ['a cleared zone', { data: { zone: null } }, [['data', 'zone']]],
    ['an un-marked crown jewel', { data: { crownJewel: false } }, [['data', 'crownJewel']]],
    ['a drag to the root boundary', { parentId: '' }, [['parentId']]],
    ['an origin position', { position: { x: 0, y: 0 } }, [['position', 'x'], ['position', 'y']]],
  ])('keeps %s', (_name, updates, expected) => {
    expect(editPaths(updates)).toEqual(expected)
  })
})

describe('editPaths — depth', () => {
  it('names the leaf, not the branch it sits on', () => {
    expect(editPaths({ data: { description: 'd' } })).toEqual([['data', 'description']])
  })

  it('names every leaf of a compound value', () => {
    expect(editPaths({ position: { x: 5, y: 6 } })).toEqual([['position', 'x'], ['position', 'y']])
  })

  it('names nothing for an object with no keys, rather than standing for its whole subtree', () => {
    expect(editPaths({ data: {} })).toEqual([])
    expect(editPaths({})).toEqual([])
  })
})

describe('projectEdit', () => {
  const node = () => ({
    id: 'n-1',
    type: 'PROCESS',
    position: { x: 1, y: 2 },
    parentId: 'b1',
    width: 300,
    data: {
      label: 'N', description: 'd', zone: 'PUBLIC', crownJewel: true,
      controls: ['ctl-1'], conduits: [{ peerId: 'p1' }],
    },
  })

  it('carries only what the edit names', () => {
    expect(projectEdit(node(), { data: { description: 'edited' } }))
      .toEqual({ id: 'n-1', data: { description: 'd' } })
  })

  it('always carries the id, which is how the write addresses the element', () => {
    expect(projectEdit(node(), {})).toEqual({ id: 'n-1' })
  })

  it('leaves an unnamed sibling behind', () => {
    const projected: any = projectEdit(node(), { data: { label: 'x' } })
    expect(projected.data).not.toHaveProperty('description')
    expect(projected).not.toHaveProperty('position')
    expect(projected).not.toHaveProperty('parentId')
  })

  it('reads the VALUE from the element, not from the edit', () => {
    // The element has already been merged, and it is the merged element the writer must see — the
    // edit object only says which fields travel.
    expect(projectEdit({ id: 'n-1', data: { description: 'merged' } }, { data: { description: 'stale' } }))
      .toEqual({ id: 'n-1', data: { description: 'merged' } })
  })

  it('carries a compound value whole', () => {
    expect(projectEdit(node(), { position: { x: 9, y: 9 } }))
      .toEqual({ id: 'n-1', position: { x: 1, y: 2 } })
  })

  it('carries a list by reference to the merged element, not rebuilt', () => {
    const source = node()
    const projected: any = projectEdit(source, { data: { conduits: [] } })
    expect(projected.data.conduits).toBe(source.data.conduits)
  })

  it.each([
    ['a cleared zone', { data: { zone: null } }, { id: 'n-1', data: { zone: 'PUBLIC' } }],
    ['a drag to the root', { parentId: '' }, { id: 'n-1', parentId: 'b1' }],
    ['a width', { width: 0 }, { id: 'n-1', width: 300 }],
  ])('carries %s', (_name, updates, expected) => {
    expect(projectEdit(node(), updates)).toEqual(expected)
  })

  it('skips a named path the element does not hold rather than writing undefined', () => {
    const projected = projectEdit({ id: 'n-1', data: {} }, { data: { zone: null } })
    expect(projected).toEqual({ id: 'n-1' })
    expect('zone' in ((projected as any).data ?? {})).toBe(false)
  })

  it('does not touch the element it reads from', () => {
    const source = node()
    const before = JSON.stringify(source)
    projectEdit(source, { data: { description: 'x' }, position: { x: 1, y: 1 } })
    expect(JSON.stringify(source)).toBe(before)
  })
})

/**
 * The optimistic merge, as a new element. It must merge exactly as DtUtils.deepMerge does, and write nothing: the
 * store's elements are replaced, never written in place.
 */
describe('mergeEdit', () => {
  const deepMerge = (target: any, updates: any) => new DtUtils({} as any).deepMerge(target, updates)
  const element = () => ({
    id: 'n1',
    position: { x: 1, y: 2 },
    data: { label: 'A', zone: 'PUBLIC', controls: ['c1'], nested: { a: 1, b: { c: 2 } }, list: [1, 2] },
  })

  it.each([
    ['a nested field', { data: { label: 'B' } }],
    ['a field at depth', { data: { nested: { b: { c: 3 } } } }],
    ['a new branch', { data: { added: { x: 1 } } }],
    ['an array, replaced', { data: { controls: ['c2'] } }],
    ['null, which clears', { data: { zone: null } }],
    ['undefined', { data: { zone: undefined } }],
    ['an object onto an array', { data: { list: { extra: true } } }],
    ['an object onto a primitive', { data: { label: { text: 'B' } } }],
  ])('merges %s as DtUtils.deepMerge does', (_case, updates) => {
    expect(mergeEdit(element(), updates)).toEqual(deepMerge(element(), updates))
  })

  it('keeps an array an array when an object is merged onto it', () => {
    const merged: any = mergeEdit(element(), { data: { list: { extra: true } } })
    expect(Array.isArray(merged.data.list)).toBe(true)
    expect([...merged.data.list]).toEqual([1, 2])
    expect(merged.data.list.extra).toBe(true)
  })

  it('keeps a class instance\'s prototype when merging into it', () => {
    class Box { size = 1; area () { return this.size * 2 } }
    const merged: any = mergeEdit({ id: 'n1', data: { box: new Box() } }, { data: { box: { size: 3 } } })
    expect(merged.data.box).toBeInstanceOf(Box)
    expect(merged.data.box.area()).toBe(6)
  })

  it('skips __proto__, constructor and prototype, at any depth', () => {
    const updates = JSON.parse('{"__proto__":{"polluted":1},"data":{"constructor":{"x":1},"nested":{"prototype":{"y":1},"a":5}}}')
    const merged: any = mergeEdit(element(), updates)
    expect(({} as any).polluted).toBeUndefined()
    expect(merged.polluted).toBeUndefined()
    expect(Object.hasOwn(merged.data, 'constructor')).toBe(false)
    expect(Object.hasOwn(merged.data.nested, 'prototype')).toBe(false)
    expect(merged.data.nested.a).toBe(5)
  })

  it('writes nothing to the element, copies the objects on the merged path and shares the rest', () => {
    const source = element()
    const before = JSON.stringify(source)
    const merged: any = mergeEdit(source, { data: { nested: { a: 9 } } })

    expect(JSON.stringify(source)).toBe(before)
    expect(merged).not.toBe(source)
    expect(merged.data).not.toBe(source.data)
    expect(merged.data.nested).not.toBe(source.data.nested)
    expect(merged.position).toBe(source.position)
    expect(merged.data.controls).toBe(source.data.controls)
    expect(merged.data.nested.b).toBe(source.data.nested.b)
  })

  it('builds from the raw element and edit, never their reactive proxies', () => {
    const merged: any = mergeEdit(reactive(element()), reactive({ data: { controls: ['c2'] } }))
    expect(isReactive(merged.position)).toBe(false)
    expect(isReactive(merged.data.controls)).toBe(false)
  })
})
