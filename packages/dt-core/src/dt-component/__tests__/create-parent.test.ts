/**
 * A new component is created under the parent its node names (`parentNode`), under the default boundary when that is
 * empty, and not at all when neither names a boundary: a connect built from an empty id matches every boundary.
 */
import { describe, it, expect, vi } from 'vitest'
import { DtComponent } from '../dt-component.js'

const node = (parentNode?: string) => ({
  id: '', type: 'PROCESS', position: { x: 0, y: 0 }, data: { label: 'N', description: '' },
  ...(parentNode !== undefined && { parentNode }),
})

const make = () => {
  const dt = new DtComponent({} as any)
  const performMutation = vi.fn().mockResolvedValue({ id: 'new' })
  ;(dt as any).dtUtils.performMutation = performMutation
  return { dt, performMutation, parentOf: () => performMutation.mock.calls[0][0].variables.parentBoundaryId }
}

describe('DtComponent.createComponentNode — the parent boundary', () => {
  it('creates the component under the boundary its node names', async () => {
    const { dt, parentOf } = make()
    await dt.createComponentNode({ newNode: node('b7'), classId: '', defaultBoundaryId: 'root' })
    expect(parentOf()).toBe('b7')
  })

  it('creates the component under the default boundary when its node names none', async () => {
    for (const parentNode of ['', undefined]) {
      const { dt, parentOf } = make()
      await dt.createComponentNode({ newNode: node(parentNode), classId: '', defaultBoundaryId: 'root' })
      expect(parentOf()).toBe('root')
    }
  })

  it('refuses a create that names no boundary at all', async () => {
    const { dt, performMutation } = make()
    await expect(dt.createComponentNode({ newNode: node(''), classId: '', defaultBoundaryId: '' })).rejects.toThrow(/parentBoundary/)
    expect(performMutation).not.toHaveBeenCalled()
  })
})
