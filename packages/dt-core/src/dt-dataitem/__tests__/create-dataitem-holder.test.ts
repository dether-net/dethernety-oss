/**
 * Which model and holder a new data item is linked to at create.
 *
 * The item always joins its model. A holder is optional: without one the create sends no holder connect at all,
 * and the holders that list the item connect it when they are written. A model id that names nothing usable is
 * refused before anything is sent, since a connect built from it would carry no condition.
 */
import { describe, it, expect, vi } from 'vitest'
import { DtDataItem } from '../dt-dataitem.js'

const HOLDER_KEYS = ['component', 'dataFlow', 'securityBoundary', 'elements']
const on = (id: string) => ({ connect: { where: { node: { id: { eq: id } } } } })

const create = async (args: Record<string, unknown>) => {
  const dtDataitem = new DtDataItem({} as any)
  const performMutation = vi.fn().mockResolvedValue({ id: 'd1' })
  ;(dtDataitem as any).dtUtils.performMutation = performMutation
  const result = await dtDataitem.createDataItem({ name: 'D', description: '', classId: null, modelId: 'm1', ...args } as any)
  return { result, performMutation, input: performMutation.mock.calls[0]?.[0].variables.input[0] }
}

describe('DtDataItem.createDataItem — model and holder', () => {
  it('with no holder, joins the model and sends no holder connect', async () => {
    const { input } = await create({})

    expect(input.model).toEqual(on('m1'))
    for (const key of HOLDER_KEYS) expect(input).not.toHaveProperty(key)
  })

  it('with a holder, connects it on each holder type', async () => {
    const { input } = await create({ elementId: 'c1' })

    expect(input.model).toEqual(on('m1'))
    expect(input.component).toEqual(on('c1'))
    expect(input.dataFlow).toEqual(on('c1'))
    expect(input.securityBoundary).toEqual(on('c1'))
  })

  it.each([[undefined], [''], ['  ']])('refuses a model id of %j before sending anything', async (modelId) => {
    const dtDataitem = new DtDataItem({} as any)
    const performMutation = vi.fn().mockResolvedValue({ id: 'd1' })
    ;(dtDataitem as any).dtUtils.performMutation = performMutation

    await expect(
      dtDataitem.createDataItem({ name: 'D', description: '', classId: null, modelId: modelId as any }),
    ).rejects.toThrow()
    expect(performMutation).not.toHaveBeenCalled()
  })
})
