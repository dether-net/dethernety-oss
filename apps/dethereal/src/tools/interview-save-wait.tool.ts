/**
 * interview_save_wait: wait for the interview save running in this server, by its save_id, and return its outcome, or
 * `still_saving` past the call's time. It never starts, resumes or takes over a save and sends nothing about the model
 * to the platform (the session context every platform tool gets may still refresh the sign-in), so it runs without
 * asking: the save it waits for was approved when it was sent. A save not running here (none, another one, or one that
 * has ended) is refused `save_not_running`; its outcome comes with the next interview_turn or interview_read. A save
 * another sign-in runs is refused `other_sign_in`.
 */
import { z } from 'zod'
import { getConfig } from '../config.js'
import { isBinding, journalBinding } from '../interview/record/index.js'
import { InterviewJournalError } from '../interview/record/journal.js'
import { waitSave, type SaveReply } from '../interview/save/steps.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { ClientFreeTool, type ToolContext, type ToolResult } from './base-tool.js'

const InputSchema = z.object({
  directory_path: z.string().max(4096).describe('Path to the model directory'),
  save_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe('The save_id of a save that answered saving or still_saving'),
}).strict()

export class InterviewSaveWaitTool extends ClientFreeTool<z.infer<typeof InputSchema>, SaveReply> {
  readonly name = 'interview_save_wait'
  readonly description = 'Wait for an interview save that answered saving or still_saving, by its save_id: returns its outcome, or still_saving again past the call\'s time. It starts no save and sends nothing about the model. save_not_running when that save is not running (it has ended: its outcome comes with the next interview_turn or interview_read).'
  readonly inputSchema = InputSchema

  async execute(input: z.infer<typeof InputSchema>, context: ToolContext): Promise<ToolResult<SaveReply>> {
    const dir = await validatePathConfinement(input.directory_path)
    const b = journalBinding(context.identityToken, getConfig().baseUrl)
    let reply: SaveReply
    try {
      reply = await waitSave(dir, input.save_id, isBinding(b) ? b : null)
    } catch (err) {
      // As interview_save answers it: the journal refused the run's commit over another sign-in's save.
      if (err instanceof InterviewJournalError) reply = { kind: 'refused', code: 'other_sign_in' }
      else throw err
    }
    if (reply.kind === 'refused') return { success: false, error: reply.code, data: reply }
    return { success: true, data: reply }
  }
}

export const interviewSaveWaitTool = new InterviewSaveWaitTool()
