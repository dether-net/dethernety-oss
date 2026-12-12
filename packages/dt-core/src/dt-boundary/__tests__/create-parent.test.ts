/**
 * A new boundary is created under the parent its node names (`parentNode`), under the default boundary when that is
 * empty, and not at all when neither names a boundary: a connect built from an empty id matches every boundary.
 */
import { describe, it, expect, vi } from 'vitest'
import { DtBoundary } from '../dt-boundary.js'

const node = (parentNode?: string) => ({
  id: '', type: 'BOUNDARY', position: { x: 0, y: 0 }, width: 10, height: 10, data: { label: 'B', description: '' },
  ...(parentNode !== undefined && { parentNode }),
})

const make = () => {
  const dt = new DtBoundary({} as any)
  const performMutation = vi.fn().mockResolvedValue({ id: 'new' })
  ;(dt as any).dtUtils.performMutation = performMutation
  return { dt, performMutation, parentOf: () => performMutation.mock.calls[0][0].variables.parentBoundaryId }
}

describe('DtBoundary.createBoundaryNode — the parent boundary', () => {
  it('creates the boundary under the boundary its node names', async () => {
    const { dt, parentOf } = make()
    await dt.createBoundaryNode({ newNode: node('b7'), classId: '', defaultBoundaryId: 'root' })
    expect(parentOf()).toBe('b7')
  })

  it('creates the boundary under the default boundary when its node names none', async () => {
    for (const parentNode of ['', undefined]) {
      const { dt, parentOf } = make()
      await dt.createBoundaryNode({ newNode: node(parentNode), classId: '', defaultBoundaryId: 'root' })
      expect(parentOf()).toBe('root')
    }
  })

  it('refuses a create that names no boundary at all', async () => {
    for (const defaultBoundaryId of ['', '  ']) {
      const { dt, performMutation } = make()
      await expect(dt.createBoundaryNode({ newNode: node(undefined), classId: '', defaultBoundaryId })).rejects.toThrow(/parentBoundary/)
      expect(performMutation).not.toHaveBeenCalled()
    }
  })
})
