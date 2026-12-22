/**
 * The question a risk change returns as `ask`: its tag first, on one line, the skill ending its message with it as
 * returned. Under a standing approval it is the person's only cue, so it names the operation, with a fixed word, and
 * the risk. The registered text, a generator test holds to this one, has the two in angle brackets.
 */
import { tagged } from '../triage/asks.js'
import { quoted } from '../triage/text.js'
import { cutEnd } from './render/names.js'
import { neutral } from './render/neutral.js'
import type { RiskEditOp } from './risk-log.js'

export const RISK_EDIT_ASK = '<Close|Reopen|Change the treatment of> "<ref>"? Type yes or cancel.'

/** The fixed words each operation is asked with; nothing else is ever put in their place. */
const OP_WORDS: Record<RiskEditOp, string> = { close: 'Close', reopen: 'Reopen', treatment: 'Change the treatment of' }

/** The longest reference a question quotes. */
const REF_MAX = 40

/** The question for `op` on the risk `ref`: the reference neutral, cut and quoted, so it can't carry other words. */
export const riskEditAsk = (op: RiskEditOp, ref: string): string =>
  tagged('analyze-risk-edit', `${OP_WORDS[op]} ${quoted(cutEnd(neutral(ref), REF_MAX))}? Type yes or cancel.`)

export const RAISE_RISK_ASK = 'Raise finding "<id>" as a new risk on model "<model>"? Type yes, or cancel. Your own words for a part: say which, and I prepare it again.'

export const RAISE_LINK_ASK = 'Link <n> more <piece|pieces> of evidence to "<ref>"? Type yes or cancel.'

/** The question for linking `n` more keys to the risk `ref` a finding records: the reference neutral, cut and quoted. */
export const raiseLinkAsk = (n: number, ref: string): string =>
  tagged('analyze-raise-link', `Link ${n} more ${n === 1 ? 'piece' : 'pieces'} of evidence to ${quoted(cutEnd(neutral(ref), REF_MAX))}? Type yes or cancel.`)

export const RAISE_ADOPT_ASK = 'Record "<ref>" for finding "<id>", linking nothing? Type yes or cancel.'

/** The question for recording the risk `ref` for finding `findingId`: both neutral, cut and quoted. */
export const raiseAdoptAsk = (ref: string, findingId: string): string =>
  tagged('analyze-raise-adopt', `Record ${quoted(cutEnd(neutral(ref), REF_MAX))} for finding ${quoted(cutEnd(neutral(findingId), REF_MAX))}, linking nothing? Type yes or cancel.`)

/** The question for raising finding `findingId` on the model named `model`: both neutral, cut and quoted. */
export const raiseRiskAsk = (findingId: string, model: string): string =>
  tagged('analyze-raise-risk', `Raise finding ${quoted(cutEnd(neutral(findingId), REF_MAX))} as a new risk on model ${quoted(cutEnd(neutral(model), REF_MAX))}? Type yes, or cancel. Your own words for a part: say which, and I prepare it again.`)
