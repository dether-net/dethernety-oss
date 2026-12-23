// @vitest-environment happy-dom
/** The duplicates dialog: nothing chosen beforehand, what it says about each issue, and what it hands on. */
import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { issue } from '@/utils/issues/__tests__/issueFixtures'
import CloseDuplicatesDialog from '../CloseDuplicatesDialog.vue'
import { vuetifyStubs } from './issueStubs'

enableAutoUnmount(afterEach)

const list = [
  issue({ id: 'a', name: 'Alpha', severity: 'high' }),
  issue({ id: 'b', name: 'Beta', status: 'closed', closeReason: 'fixed' }),
  issue({ id: 'c', name: 'Gamma', status: 'closed', closeReason: 'duplicate' }),
]
const open = (over: Record<string, unknown> = {}) =>
  mount(CloseDuplicatesDialog, {
    props: { show: true, issues: list, duplicate: null, busy: false, error: null, ...over },
    global: { stubs: vuetifyStubs },
  })
type W = ReturnType<typeof open>
const confirmBtn = (w: W) => w.find('.duplicates-confirm')
const choose = (w: W, id: string) => w.find(`input[type="radio"][value="${id}"]`).setValue(true)

describe('closing ticked issues as duplicates', () => {
  it('asks which one stays, chooses nothing itself, and hands the choice on', async () => {
    const w = open()
    expect(w.text()).toContain('Which issue stays?')
    expect(w.findAll('input[type="radio"]').some((r) => (r.element as HTMLInputElement).checked)).toBe(false)
    expect(confirmBtn(w).attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('Choose the issue that stays.')
    await choose(w, 'a')
    await confirmBtn(w).trigger('click')
    expect(w.emitted('confirm')).toEqual([['a']])
  })

  it('shows each issue with its severity, status and model, and what closing does', () => {
    const w = open()
    expect(w.findAll('.duplicates-option')[0]!.text()).toContain('High · Open · Shop')
    expect(w.text()).toContain(
      'The other 2 are closed as duplicates. Their links are added to the one that stays; their log and fields stay with them.',
    )
  })

  it('says when the chosen one is closed, and does not offer one that is a duplicate itself', async () => {
    const w = open()
    expect(w.find('.duplicates-closed').exists()).toBe(false)
    await choose(w, 'b')
    expect(w.find('.duplicates-closed').text()).toBe('The issue you chose is closed. It stays closed.')
    expect(w.find('input[value="c"]').attributes('disabled')).toBeDefined()
  })

  it('stays open with the reason when it failed, and cannot be cancelled while it runs', async () => {
    const w = open({ error: 'Someone else changed this issue.' })
    expect(w.find('[role="alert"]').text()).toBe('Someone else changed this issue.')
    await w.setProps({ busy: true })
    await w.find('.duplicates-cancel').trigger('click')
    expect(w.emitted('cancel')).toBeUndefined()
  })

  it('forgets the choice when it opens again', async () => {
    const w = open()
    await choose(w, 'a')
    await w.setProps({ show: false })
    await w.setProps({ show: true })
    expect(confirmBtn(w).attributes('disabled')).toBeDefined()
  })
})

describe('closing one issue as a duplicate', () => {
  it('offers the other issues that can stay, searched, and never confirms one the search hides', async () => {
    const w = open({ duplicate: issue({ id: 'x', name: 'Copy' }), issues: [...list, issue({ id: 'x', name: 'Copy' })] })
    expect(w.text()).toContain('Which issue is "Copy" a duplicate of?')
    expect(w.findAll('.duplicates-name').map((n) => n.text())).toEqual(['Alpha', 'Beta'])
    await choose(w, 'a')
    await w.find('.filter-search').setValue('beta')
    expect(w.findAll('.duplicates-name').map((n) => n.text())).toEqual(['Beta'])
    expect(confirmBtn(w).attributes('disabled')).toBeDefined()
    await w.find('.filter-search').setValue('nothing like it')
    expect(w.text()).toContain('No issue matches.')
  })

  it('shows the first 50 and says how many more there are', () => {
    const many = Array.from({ length: 53 }, (_, i) => issue({ id: `n${i}`, name: `Issue ${i}` }))
    const w = open({ duplicate: issue({ id: 'x' }), issues: many })
    expect(w.findAll('.duplicates-option')).toHaveLength(50)
    expect(w.text()).toContain('3 more. Search to find them.')
  })
})
