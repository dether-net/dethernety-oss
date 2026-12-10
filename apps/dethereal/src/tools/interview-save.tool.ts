/**
 * interview_save: push the interview's model to the platform, as one journaled save that a retry and a replay finish
 * exactly once. A retry with the same save_id returns the save's outcome, or `still_saving` while it runs.
 */
import { z } from 'zod'
import { buildToolContext } from '../client/tool-context.js'
import { getConfig } from '../config.js'
import { isBinding, journalBinding } from '../interview/record/index.js'
import { InterviewJournalError } from '../interview/record/journal.js'
import { removeReadBackup } from '../interview/read/backup.js'
import { realPlatform } from '../interview/save/platform.js'
import { runSave, type FaultHook, type SaveReply } from '../interview/save/steps.js'
import { validatePathConfinement } from '../utils/path-confinement.js'
import { rememberFolder } from '../utils/platform-settings.js'
import { ClientDependentTool, type ToolContext, type ToolResult } from './base-tool.js'
import { folderChoiceFromInputs, folderRefused } from './list-folders.tool.js'

declare const __DETHEREAL_DEV__: boolean | undefined

const InputSchema = z.object({
  directory_path: z.string().max(4096).describe('Path to the model directory'),
  save_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe('This save\'s id: a retry with the same id saves once and returns its outcome'),
  deletions: z.number().int().min(0).max(1_000_000).describe('How many platform elements the save deletes, as the approval showed: the server refuses a different count'),
  deletions_digest: z.string().regex(/^(?:[0-9a-f]{16})?$/).optional().describe('The deleted set\'s digest, as the turn\'s deletions_pending gave it: the server deletes that set or nothing. Ignored when deletions is 0, and an empty one is none'),
  folder_id: z.string().max(256).optional().describe('The first save only: an existing folder to put the model in, by its id from list_folders; give folder_name with it'),
  folder_name: z.string().max(1000).optional().describe('The name of the folder folder_id names, as list_folders gives it'),
  new_folder_name: z.string().max(1000).optional().describe('The first save only: a folder to put the model in, by name (used if one of exactly that name exists there, otherwise created)'),
  parent_folder_id: z.string().max(256).optional().describe('With new_folder_name: the folder it goes in (default: the top level)'),
  reimport: z.boolean().optional().describe('After import_unknown, the person\'s word that the model is to be made again: a new import (a duplicate on the platform is accepted)'),
  recreate_controls: z.array(z.object({
    fact_id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
    key: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  }).strict()).max(500).optional().describe('Controls the save reported as not known (their making may have reached the platform), each by its fact and key: the person\'s word that each is to be made again (a duplicate on the platform is accepted)'),
  wait: z.boolean().optional().describe('Wait for the save\'s outcome (at the sign-off\'s save, or a pause): the call returns it, or still_saving past its time. Without it the call returns saving once the save starts, and the outcome comes with the next interview_turn or interview_read'),
}).strict()

/** The fault a developer build injects; none in a shipped build, where this branch is removed. */
export async function devFault(): Promise<FaultHook | null> {
  if (typeof __DETHEREAL_DEV__ !== 'undefined' && __DETHEREAL_DEV__) {
    return (await import('../interview/save/fault.js')).faultFromEnv()
  }
  return null
}

export class InterviewSaveTool extends ClientDependentTool<z.infer<typeof InputSchema>, SaveReply> {
  readonly name = 'interview_save'
  readonly description = 'Save the interview\'s model to the platform as one journaled push: a retry with the same save_id saves once and returns the outcome (still_saving while it runs). Returns saving at once unless wait is set; busy when another save of the model runs (with wait, it waits for that save, then runs). The outcome is refused when the platform model changed since the last pull or push, or when deletions differs from what the push would delete.'
  readonly inputSchema = InputSchema

  async execute(input: z.infer<typeof InputSchema>, context: ToolContext): Promise<ToolResult<SaveReply>> {
    const client = context.apolloClient
    if (!client) return { success: false, error: context.clientUnavailableReason ?? 'not_signed_in' }
    const dir = await validatePathConfinement(input.directory_path)
    const folder = folderChoiceFromInputs(input)
    if ('refusal' in folder) return folderRefused(folder.refusal)
    const b = journalBinding(context.identityToken, getConfig().baseUrl)
    const binding = isBinding(b) ? b : null
    let reply: SaveReply
    try {
      reply = await runSave(
        {
          dir,
          saveId: input.save_id,
          deletions: input.deletions,
          ...(input.deletions_digest ? { deletionsDigest: input.deletions_digest } : {}),
          folder: folder.choice,
          ...(input.reimport ? { reimport: true } : {}),
          ...(input.recreate_controls?.length ? { recreateControls: input.recreate_controls.map((c) => ({ fact: c.fact_id, key: c.key })) } : {}),
          ...(input.wait ? {} : { background: true }),
        },
        {
          platform: realPlatform(client),
          binding,
          fault: await devFault(),
          ...(context.settlement ? { settlement: context.settlement } : {}),
          // Each step's platform from a fresh context: the same identity at the same origin, or none.
          session: async () => {
            if (!binding) return null
            const fresh = await buildToolContext()
            const now = journalBinding(fresh.identityToken, getConfig().baseUrl)
            if (!isBinding(now) || now.sub !== binding.sub || now.origin !== binding.origin || !fresh.apolloClient) return null
            return realPlatform(fresh.apolloClient)
          },
          removeReadBackup: (backupDir, saveId) => removeReadBackup(backupDir, saveId, binding),
          rememberFolder: (folderId) => rememberFolder(getConfig().baseUrl, folderId),
        },
      )
    } catch (err) {
      // The journal refused a commit over another sign-in's save: nothing was written.
      if (err instanceof InterviewJournalError) reply = { kind: 'refused', code: 'other_sign_in' }
      else throw err
    }
    if (reply.kind === 'refused') return { success: false, error: reply.code, data: reply }
    return { success: true, data: reply }
  }
}

export const interviewSaveTool = new InterviewSaveTool()
