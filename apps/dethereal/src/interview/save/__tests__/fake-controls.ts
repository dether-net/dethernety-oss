/**
 * The save's control calls, faked: each call recorded, each answer as the test sets it. With nothing set, the model is
 * in no folder, a control is made with the next id, takes its fields, has one countermeasure and is attached.
 */
import type { SavePlatform } from '../platform.js'

export type ControlMethods = Pick<SavePlatform, 'modelFolder' | 'createControl' | 'setControlAttributes' | 'controlCountermeasures' | 'supportControl'>

export interface FakeControls {
  methods: ControlMethods
  calls: Array<{ op: keyof ControlMethods; args: unknown[] }>
  /** The answers, changed by a test as it goes. */
  set: {
    folder: string | null | 'unread'
    create: () => Promise<string | 'unknown'>
    attributes: boolean
    countermeasures: number | 'unread'
    support: boolean
    /** Called as an attachment lands: the test's platform takes it into its model. */
    onSupport: (controlId: string, elementIds: string[]) => void
  }
}

export function fakeControls(): FakeControls {
  let n = 0
  const calls: FakeControls['calls'] = []
  const set: FakeControls['set'] = {
    folder: null,
    create: async () => `ctl-new-${++n}`,
    attributes: true,
    countermeasures: 1,
    support: true,
    onSupport: () => undefined,
  }
  const methods: ControlMethods = {
    async modelFolder(...args) {
      calls.push({ op: 'modelFolder', args })
      return set.folder
    },
    async createControl(...args) {
      calls.push({ op: 'createControl', args })
      return set.create()
    },
    async setControlAttributes(...args) {
      calls.push({ op: 'setControlAttributes', args })
      return set.attributes
    },
    async controlCountermeasures(...args) {
      calls.push({ op: 'controlCountermeasures', args })
      return set.countermeasures
    },
    async supportControl(...args) {
      calls.push({ op: 'supportControl', args })
      if (set.support) set.onSupport(...args)
      return set.support
    },
  }
  return { methods, calls, set }
}

/** For a test whose record has no controls: any control call fails it. */
export const noControlCalls: ControlMethods = {
  modelFolder: async () => { throw new Error('no control call expected') },
  createControl: async () => { throw new Error('no control call expected') },
  setControlAttributes: async () => { throw new Error('no control call expected') },
  controlCountermeasures: async () => { throw new Error('no control call expected') },
  supportControl: async () => { throw new Error('no control call expected') },
}
