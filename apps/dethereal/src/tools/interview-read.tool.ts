/**
 * interview_read: a part's opening in one call. It brings the person's edits on the platform into the local model
 * under the interview's lock, reconciles the interview's record with them, merges the workflow state, checks the
 * model, and shows a waiting save's outcome. It reads nothing over answers not yet saved, except once after a refused
 * save (`after_refused_save`), after backing up the local model.
 */
import { z } from 'zod'
import { getConfig } from '../config.js'
import { ClientFreeTool, type ToolContext, type ToolResult } from './base-tool.js'
import { runRead, type ReadData } from '../interview/read/read.js'

const InputSchema = z.object({
  directory_path: z.string().max(4096).describe('Path to the model directory'),
  after_refused_save: z.boolean().optional()
    .describe('Read once after a save the platform refused because it changed: the local model is backed up first, then replaced'),
  read_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('This read\'s id: a retry with the same id is shown the save outcome it acknowledged'),
}).strict()

export class InterviewReadTool extends ClientFreeTool<z.infer<typeof InputSchema>, ReadData> {
  readonly name = 'interview_read'
  readonly description = 'A part\'s opening in one call: brings the person\'s edits on the platform into the local model, says what they deleted and edited, checks the model and shows a waiting save\'s outcome. It reads nothing over unsaved answers (unsaved_changes: save first), except once after a refused save (after_refused_save). edits_not_read_yet: send the read again.'
  readonly inputSchema = InputSchema

  async execute(input: z.infer<typeof InputSchema>, context: ToolContext): Promise<ToolResult<ReadData>> {
    const config = getConfig()
    const r = await runRead(input, {
      client: context.apolloClient ?? null,
      identityToken: context.identityToken,
      platformUrl: config.baseUrl,
      debug: config.debug,
      ...(context.settlement ? { settlement: context.settlement } : {}),
    })
    if (r.ok) return { success: true, data: r.data }
    // A refusal carries the save's refusal and the backup's path when it has them (`refusal_already_read`,
    // `changed_since_backup`): the re-apply and the person need them.
    return {
      success: false,
      error: r.code,
      data: { retryable: r.retryable, ...(r.refusal ? { refusal: r.refusal } : {}), ...(r.backup_path ? { backup_path: r.backup_path } : {}) },
    } as unknown as ToolResult<ReadData>
  }
}

export const interviewReadTool = new InterviewReadTool()
