import type { AnalysisStatus } from '@dethernety/dt-core'

/** What a paused analysis asks, for the progress dialog to show. */
export interface AnalysisQuestion {
  /** The same for as long as the same question is open, so that a refresh does not take a begun answer away. */
  key: string
  text: string
  answer: 'single' | 'multiple' | 'text'
  options: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The first question that waits: a module asks one at a time, and the next one comes with the next refresh. */
const firstInterrupt = (status?: AnalysisStatus | null): { id?: unknown, value: unknown } | null => {
  if (status?.status !== 'interrupted' || !isRecord(status.interrupts)) return null
  const [first] = Object.values(status.interrupts)
  const interrupt = Array.isArray(first) ? first[0] : null
  return isRecord(interrupt) && interrupt.value ? { id: interrupt.id, value: interrupt.value } : null
}

/** A question with a `type` belongs to the module's own workspace, on the results page. */
export const asksInWorkspace = (status?: AnalysisStatus | null): boolean => {
  const value = firstInterrupt(status)?.value
  return isRecord(value) && Boolean(value.type)
}

/**
 * The question of a paused analysis, or null. A module sends `{ question, answer_type, options }`, as an object or as
 * JSON. Anything else it sends is shown as it is, and a question without usable options is answered in words.
 */
export const questionOf = (status?: AnalysisStatus | null): AnalysisQuestion | null => {
  const interrupt = firstInterrupt(status)
  if (!interrupt || asksInWorkspace(status)) return null

  let sent = interrupt.value
  if (typeof sent === 'string') {
    try {
      sent = JSON.parse(sent)
    } catch {
      // Plain words: the question itself.
    }
  }
  const asked = isRecord(sent) ? sent : { question: sent }
  const options = Array.isArray(asked.options) ? asked.options.map(String) : []
  const choice = asked.answer_type === 'single' || asked.answer_type === 'multiple' ? asked.answer_type : null
  return {
    key: JSON.stringify([interrupt.id, interrupt.value]),
    text: typeof asked.question === 'string' ? asked.question : String(asked.question ?? JSON.stringify(sent)),
    answer: choice && options.length > 0 ? choice : 'text',
    options,
  }
}
