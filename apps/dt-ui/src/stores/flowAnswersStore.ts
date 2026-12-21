import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { lifecycleStatus } from '@/composables/useFindingDisposition'
import { useFlowStore } from '@/stores/flowStore'
import { connectionBlockOf, hasConnectionAnswer, sharedAnswers, type ConnectionBlock, type FormClass } from '@/utils/connectionAnswers'

/** A flow's class answers as read: with the class's connection block, or null when it has none. */
export type FlowAnswers =
  | { state: 'loading' }
  | { state: 'read', classId: string, className: string, block: ConnectionBlock | null, values: Record<string, unknown> }
  /** No class was found: the flow has none, or its class could not be read. */
  | { state: 'no-class' }
  | { state: 'error' }
type ReadAnswers = Extract<FlowAnswers, { state: 'read' }>

/** A flow's open findings about its connection answers, the worst first; while they are read again, the ones known. */
export interface FlowProblems {
  state: 'reading' | 'read' | 'error'
  found: { name: string, score: number }[]
}

/** What giving one flow's answers to others did: each flow filled, found answered meanwhile, or not written. */
export interface SharedResult {
  filled: string[]
  answered: string[]
  failed: string[]
  /** How many decisions on the filled flows' findings need another review. */
  stale: number
}

/** A flow takes two reads, its class and its answers, and one more for its findings: this many turns run at once. */
export const READS_AT_ONCE = 4

/**
 * The class answers of data flows, read on demand for the open model: the model's load carries neither a flow's class nor
 * its answers. Kept until the flow's class or attributes are saved, or the model changes; the flow store's actions are
 * followed, so no caller has to say so.
 */
export const useFlowAnswersStore = defineStore('flowAnswers', () => {
  const flowStore = useFlowStore()
  const answers = ref(new Map<string, FlowAnswers>())
  const answersOf = (flowId: string): FlowAnswers | undefined => answers.value.get(flowId)
  const problems = ref(new Map<string, FlowProblems>())
  const problemsOf = (flowId: string): FlowProblems | undefined => problems.value.get(flowId)

  // A read applies only while its flow's generation is current: a change to the flow, or another model, supersedes it.
  let epoch = 0
  const generations = new Map<string, number>()
  /** Whether what is asked about a flow now still applies when it is answered. */
  const askedNow = (flowId: string): (() => boolean) => {
    const from = { epoch, generation: generations.get(flowId) ?? 0 }
    return () => from.epoch === epoch && from.generation === (generations.get(flowId) ?? 0)
  }
  const forget = (flowId: string): void => {
    generations.set(flowId, (generations.get(flowId) ?? 0) + 1)
    answers.value.delete(flowId)
    problems.value.delete(flowId)
  }
  watch(() => flowStore.modelId, () => {
    epoch++
    answers.value = new Map()
    problems.value = new Map()
  })
  /** How often each flow's class or answers were written here. */
  const writes = new Map<string, number>()
  /** How many of them have not ended: until then, what a read answers may be from before or after the write. */
  const underWay = new Map<string, number>()
  flowStore.$onAction(({ name, args, after, onError }) => {
    const input = args[0] as { componentId?: string, dataFlowId?: string } | undefined
    const flowId = name === 'updateDataFlowClass' || name === 'deleteDataFlow'
      ? input?.dataFlowId
      : name === 'setInstantiationAttributes' || name === 'setInstantiationAttributesWithStaleCount' ? input?.componentId : undefined
    if (!flowId) return
    writes.set(flowId, (writes.get(flowId) ?? 0) + 1)
    underWay.set(flowId, (underWay.get(flowId) ?? 0) + 1)
    // Whatever the write answered: a failed one may still have landed.
    const ended = () => {
      underWay.set(flowId, (underWay.get(flowId) ?? 1) - 1)
      forget(flowId)
    }
    after(ended)
    onError(ended)
  })

  let running = 0
  const waiting: (() => void)[] = []
  const inTurn = async <T>(run: () => Promise<T>): Promise<T> => {
    // A turn that ends goes to the next one waiting, so the count of those running does not change then.
    if (running >= READS_AT_ONCE) await new Promise<void>(resolve => waiting.push(resolve))
    else running++
    try {
      return await run()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }

  const fetchAnswers = async (flowId: string): Promise<FlowAnswers> => {
    try {
      const klass = await flowStore.getDataFlowClass({ dataFlowId: flowId }) as FormClass | undefined
      if (!klass?.id) return { state: 'no-class' }
      const values = await flowStore.getAttributesFromClassRelationship({ componentId: flowId, classId: klass.id })
      return { state: 'read', classId: klass.id, className: klass.name, block: connectionBlockOf(klass), values: (values ?? {}) as Record<string, unknown> }
    } catch (error) {
      console.error('The answers of a data flow could not be read', error)
      return { state: 'error' }
    }
  }

  const reading = new Map<string, Promise<void>>()
  /**
   * Reads a flow's answers, unless they are held; one being read is waited for. One that failed is read again, and so is
   * one with no class found, which may have been a failure too.
   */
  const read = async (flowId: string): Promise<void> => {
    const known = answers.value.get(flowId)
    if (known?.state === 'loading') return reading.get(flowId)
    if (known?.state === 'read') return
    const applies = askedNow(flowId)
    answers.value.set(flowId, { state: 'loading' })
    const run = inTurn(() => fetchAnswers(flowId)).then(found => {
      if (applies()) answers.value.set(flowId, found)
    })
    reading.set(flowId, run)
    return run
  }

  /**
   * Reads a flow's answers, unless held, and its findings, always: a finding can be decided elsewhere. One counts when it
   * names a question of the class's block and nobody has decided it away; the policy is the one judge of an answer.
   */
  const readProblems = async (flowId: string): Promise<void> => {
    const applies = askedNow(flowId)
    const known = problems.value.get(flowId)?.found ?? []
    problems.value.set(flowId, { state: 'reading', found: known })
    await read(flowId)
    if (!applies()) return
    const own = answers.value.get(flowId)
    const keys = new Set(own?.state === 'read' ? (own.block?.questions ?? []).map(question => question.key) : [])
    if (keys.size === 0) {
      problems.value.set(flowId, { state: 'read', found: [] })
      return
    }
    try {
      const exposures = await inTurn(() => flowStore.getExposures({ elementId: flowId }))
      if (!applies()) return
      const found = exposures
        .filter(exposure => !!exposure.questionKey && keys.has(exposure.questionKey) && lifecycleStatus(exposure) !== 'disposed')
        .map(exposure => ({ name: exposure.name, score: exposure.score ?? 0 }))
        .sort((a, b) => b.score - a.score)
      problems.value.set(flowId, { state: 'read', found })
    } catch (error) {
      console.error('The findings of a data flow could not be read', error)
      if (applies()) problems.value.set(flowId, { state: 'error', found: known })
    }
  }

  /** A flow's answers as the platform holds them now, when its class has the block. */
  const readNow = async (flowId: string): Promise<(ReadAnswers & { block: ConnectionBlock }) | null> => {
    forget(flowId)
    await read(flowId)
    const found = answers.value.get(flowId)
    return found?.state === 'read' && found.block ? { ...found, block: found.block } : null
  }

  /** The element a flow goes to, as the model has it now. */
  const serverOf = (flowId: string): string | undefined => flowStore.edges.find(edge => edge.id === flowId)?.target

  /** The other flows to the same server that nobody has answered and that can take some of this flow's answers. */
  const unansweredBeside = async (flowId: string): Promise<{ flowId: string, name: string }[]> => {
    const target = serverOf(flowId)
    const own = target ? await readNow(flowId) : null
    if (!own || Object.keys(sharedAnswers(own.block, own.values, own.block)).length === 0) return []
    const others = flowStore.edges.filter(edge => edge.target === target && edge.id !== flowId)
    const read = await Promise.all(others.map(edge => readNow(edge.id)))
    return others.flatMap((edge, i) => {
      const other = read[i]
      if (!other || hasConnectionAnswer(other.block, other.values) ||
        Object.keys(sharedAnswers(own.block, own.values, other.block)).length === 0) return []
      return [{ flowId: edge.id, name: typeof edge.label === 'string' && edge.label !== '' ? edge.label : 'a flow' }]
    })
  }

  /**
   * Gives a flow's answers to other flows, one after another: only the answers that count and are not the caller's own,
   * written beside what each flow holds. Each is read again just before, and one answered meanwhile is left alone. Nothing
   * more is written once this flow is saved again or the model changes, nor to a flow that no longer shares its server or
   * is being saved.
   */
  const shareAnswers = async (flowId: string, others: readonly string[]): Promise<SharedResult> => {
    const result: SharedResult = { filled: [], answered: [], failed: [], stale: 0 }
    const server = serverOf(flowId)
    const from = { epoch, writes: writes.get(flowId) }
    const mayWrite = (other: string): boolean => from.epoch === epoch && from.writes === writes.get(flowId) &&
      !underWay.get(flowId) && !underWay.get(other) && server !== undefined && serverOf(flowId) === server && serverOf(other) === server
    const own = await readNow(flowId)
    for (const other of others) {
      const held = own && mayWrite(other) ? await readNow(other) : null
      if (!own || !held || !mayWrite(other)) {
        result.failed.push(other)
        continue
      }
      if (hasConnectionAnswer(held.block, held.values)) {
        result.answered.push(other)
        continue
      }
      const attributes = sharedAnswers(own.block, own.values, held.block)
      if (Object.keys(attributes).length === 0) {
        result.failed.push(other)
        continue
      }
      try {
        const answer = await flowStore.setInstantiationAttributesWithStaleCount({ componentId: other, classId: held.classId, attributes })
        result[answer?.success ? 'filled' : 'failed'].push(other)
        result.stale += answer?.staleFlippedCount ?? 0
      } catch (error) {
        console.error('Connection answers could not be saved', error)
        result.failed.push(other)
      }
    }
    return result
  }

  return { answersOf, read, serverOf, problemsOf, readProblems, unansweredBeside, shareAnswers }
})
