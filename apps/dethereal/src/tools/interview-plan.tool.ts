/**
 * interview_plan: the key parts' class checks, built inside the call at Part 5's opening, and the count of risks left
 * unchecked, again at the final read-back. Nothing of the plan is kept between calls or written to the model.
 */
import { z } from 'zod'
import { runPlan, type PlanData } from '../interview/plan/plan.js'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'

const InputSchema = z.object({
  directory_path: z.string().max(4096).describe('Path to the model directory'),
  final: z.boolean().optional().describe('The final read-back: only the count of risks left unchecked'),
}).strict()

export class InterviewPlanTool extends ClientDependentTool<z.infer<typeof InputSchema>, PlanData> {
  readonly name = 'interview_plan'
  readonly description = 'The class checks for the model\'s key parts: at most 4 messages of at most 5 lines, each line one question for the same-class parts it names (an enum line lists its options: answer enum:<value>, the value exactly as given), each message with its ending, said as given, and the count of risks left unchecked (null when it could not be counted). With no knowledge graph there are no checks. final: the count only, for the read-back.'
  readonly inputSchema = InputSchema

  async execute(input: z.infer<typeof InputSchema>, context: ToolContext): Promise<ToolResult<PlanData>> {
    const client = context.apolloClient
    if (!client) return { success: false, error: context.clientUnavailableReason ?? 'not_signed_in' }
    const r = await runPlan(input, { client })
    return r.ok ? { success: true, data: r.data } : { success: false, error: r.code }
  }
}

export const interviewPlanTool = new InterviewPlanTool()
