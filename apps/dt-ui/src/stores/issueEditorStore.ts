/**
 * issueEditorStore — opens and closes the app-level issue dialog (`IssueEditorDialog`, mounted once in
 * `layouts/default.vue`), as `riskDialogStore` does for risks. Each open answers with what happened, or null on
 * cancel. The dialog owns the write path through `issuesStore`.
 */
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { IssueSubject } from '@/utils/issues/issueForm'

export type IssueEditorArgs =
  /** From the Issues page, with its model when one is known. The page tells the outcome itself. */
  | { mode: 'new'; model: { id: string; name: string } | null }
  /** From something the issue is about: a new issue linked to it, or an existing issue to add it to. */
  | { mode: 'add'; subject: IssueSubject }
  /** From the Issues page, which tells the outcome itself. */
  | { mode: 'edit'; issueId: string }

export type IssueEditorResult = { done: 'created' | 'linked' | 'saved'; issueId: string; name: string } | null

export const useIssueEditorStore = defineStore('issueEditor', () => {
  const show = ref(false)
  const args = shallowRef<IssueEditorArgs | null>(null)
  /** Raised on every open, so the dialog starts over even when the same args come again. */
  const openCount = ref(0)
  let resolver: ((result: IssueEditorResult) => void) | null = null

  const settle = (result: IssueEditorResult) => {
    resolver?.(result)
    resolver = null
  }

  /** Open the dialog. A new open settles a pending one as null. */
  const open = (next: IssueEditorArgs): Promise<IssueEditorResult> => {
    settle(null)
    args.value = next
    openCount.value++
    show.value = true
    return new Promise((resolve) => {
      resolver = resolve
    })
  }
  const openNew = (model: { id: string; name: string } | null = null) => open({ mode: 'new', model })
  const openFor = (subject: IssueSubject) => open({ mode: 'add', subject })
  const openEdit = (issueId: string) => open({ mode: 'edit', issueId })

  const close = (result: IssueEditorResult = null): void => {
    show.value = false
    settle(result)
  }

  return { show, args, openCount, openNew, openFor, openEdit, close }
})
