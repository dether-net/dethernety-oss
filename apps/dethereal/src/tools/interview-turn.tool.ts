/**
 * interview_turn: one call per interview answer turn. The server writes the interview's state (the sidecar's patches,
 * `pending`, the floor fields asked, the part's model-file changes, the turn id) in one locked write, checks the model
 * once, and says back what it wrote. Local only: nothing reaches the platform but the change set's class lookups.
 */
import { z } from 'zod'
import { getConfig } from '../config.js'
import { CHANGE_SET_OPS } from './manifest.js'
import { ClientFreeTool, type ToolContext, type ToolResult } from './base-tool.js'
import { runTurn, type TurnData, type TurnInput } from '../interview/turn/turn.js'
import { SIDECAR_OPS } from '../interview/turn/sidecar-ops.js'
import { MAX_OPS } from '../interview/changes/ops.js'

const text = z.string().max(4096)
const InputSchema = z.object({
  directory_path: z.string().max(4096).describe('Path to the model directory'),
  turn_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe('This turn\'s id: a retry with the same id writes once'),
  sidecar: z.array(z.object({ key: z.string().max(64), op: z.enum(SIDECAR_OPS), value: z.unknown() }).strict()).max(50).optional()
    .describe('Patches to .dethereal/interview.json: set | add | remove | settle ({ match, set }); server-owned keys and pending are refused. An add and a remove or settle on one key go in separate turns (mixed_ops_on_key)'),
  // Room past the change set's own bound, so a set over it is refused by name (too_many_ops), not as bad input.
  changes: z.array(z.object({ op: z.enum(CHANGE_SET_OPS) }).passthrough()).max(MAX_OPS * 4).optional()
    .describe(`The part's model-file changes, written locally; at most ${MAX_OPS} a turn, a larger part in several turns. scope.set crown_jewels takes a list of short names, each at most 200 characters, and crown_jewel_elements an object from each of those names to a list of element ids. class.set takes a class of the element's own component type: a PROCESS class for a PROCESS, a STORE class for a STORE (class_type_mismatch)`),
  part: z.number().int().optional(),
  parts: z.number().int().optional(),
  pending_id: text.optional().describe('The next question\'s id; "" clears pending'),
  pending_text: z.string().max(4000).optional().describe('The next question\'s text'),
  pending_fields: z.array(z.object({ element: z.string().max(512), field: z.string().max(128) }).strict()).max(50).optional()
    .describe('Floor fields a question names, by the sidecar\'s element key: they join the asked log'),
  ends_part: z.number().int().optional().describe('The interview part (1–5) this turn ends: the server moves the model\'s state and checks it. Not the chunk index part'),
  signs_off: z.boolean().optional().describe('The sign-off: the state moves as far as the parts reached allow; refused push_running while a save runs'),
  read_back: z.boolean().optional().describe('This turn shows a part\'s read-back: the model is checked, and the parts with no flow no read-back has named come back as no_flow'),
  facts: z.array(z.unknown()).max(50).optional()
    .describe('Shared facts: create { kind, words, certainty, owner?, enforcing_place?, user_groups?, elements?, hop_buckets? } | confirm { id, clearly_covered?, elements? } | except { id, element, words } | correct { id, ...create } | retract { id }; all or none apply'),
  groups: z.array(z.unknown()).max(50).optional()
    .describe('User groups, applied before the facts: set { name, elements } | remove { id }'),
  placements: z.array(z.unknown()).max(50).optional()
    .describe('Data items whose placement the person confirmed complete: { data_item, places: [the ids of the parts and boundaries shown], complete: true }. The flows it travels on are recorded with them; a refusal\'s detail names what differs from what was shown, to show again and ask again.'),
  answers: z.array(z.object({
    qid: z.string().max(64),
    elementIds: z.array(z.string().max(512)).max(50),
    verdict: z.string().max(300),
    provider: z.string().max(64).optional(),
  }).strict()).max(50).optional()
    .describe('Class-check lines, from interview_plan: { qid, elementIds, verdict } with verdict open (handed to the person) | holds | doesnt | dont_know | hedged | handed:<role> | enum:<value> (an option value, as the plan line lists it) | does_not_apply:<reason>; provider: the provider whose default the person accepted. A refused line is listed in answers_refused, an invalid verdict with the ones its question takes; the others apply'),
}).strict()

export class InterviewTurnTool extends ClientFreeTool<z.infer<typeof InputSchema>, TurnData> {
  readonly name = 'interview_turn'
  readonly description = 'One interview answer turn in one call: writes the sidecar\'s patches, the next question, the floor fields asked and the part\'s model-file changes in one locked write (a retried turn_id writes once), checks the model, and says back what it wrote. Refusals marked retryable are sent again with the same turn_id.'
  readonly inputSchema = InputSchema

  async execute(input: z.infer<typeof InputSchema>, context: ToolContext): Promise<ToolResult<TurnData>> {
    const config = getConfig()
    const r = await runTurn(input as TurnInput, {
      client: context.apolloClient ?? null,
      identityToken: context.identityToken,
      platformUrl: config.baseUrl,
      debug: config.debug,
      ...(context.settlement ? { settlement: context.settlement } : {}),
    })
    if (r.ok) return { success: true, data: r.data }
    return { success: false, error: r.code, data: { retryable: r.retryable, ...(r.errors ? { errors: r.errors } : {}) } } as unknown as ToolResult<TurnData>
  }
}

export const interviewTurnTool = new InterviewTurnTool()
