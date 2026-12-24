// @vitest-environment happy-dom
/**
 * The identity migration: a dry-run first, then its changes applied; applying without one takes a second, explicit
 * step, and a failed run says why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const run = vi.fn()
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => ({ runIdentityMigration: run }) }))

import IdentityMigrationPanel from '../IdentityMigrationPanel.vue'

enableAutoUnmount(afterEach)

const mountPanel = () => mount(IdentityMigrationPanel)
type Wrapper = ReturnType<typeof mountPanel>
const press = async (w: Wrapper, label: string) => {
  await w.findAll('v-btn').find(b => b.text() === label)!.trigger('click')
  await flushPromises()
}
const labels = (w: Wrapper) => w.findAll('v-btn').map(b => b.text())

beforeEach(() => { run.mockReset() })

describe('IdentityMigrationPanel', () => {
  it('shows what a dry-run found, then applies it', async () => {
    run.mockResolvedValueOnce({ dryRun: true, totalActions: 2, details: ['a', 'b'] })
    const w = mountPanel()
    await press(w, 'Run dry-run')
    expect(run).toHaveBeenLastCalledWith({ dryRun: true })
    expect(w.text()).toContain('Dry-run: 2 actions to perform')
    expect(w.findAll('li').map(l => l.text())).toEqual(['a', 'b'])

    run.mockResolvedValueOnce({ dryRun: false, totalActions: 2, details: [] })
    await press(w, 'Apply these changes')
    expect(run).toHaveBeenLastCalledWith({ dryRun: false })
    expect(w.text()).toContain('Migration applied: 2 actions')
  })

  it('offers nothing to apply when the dry-run finds nothing', async () => {
    run.mockResolvedValueOnce({ dryRun: true, totalActions: 0, details: [] })
    const w = mountPanel()
    await press(w, 'Run dry-run')
    expect(w.findAll('v-btn').find(b => b.text() === 'Apply these changes')!.attributes('disabled')).toBe('true')
  })

  it('asks before applying without a dry-run', async () => {
    const w = mountPanel()
    ;(w.vm as unknown as { dryRunMode: boolean }).dryRunMode = false
    await flushPromises()
    expect(labels(w)).toEqual(['Go back to dry-run', 'Continue without dry-run'])
    await press(w, 'Continue without dry-run')
    expect(run).not.toHaveBeenCalled()
    expect(labels(w)).toEqual(['Apply without dry-run'])
  })

  it('says why a run failed', async () => {
    run.mockRejectedValueOnce(new Error('timed out'))
    const w = mountPanel()
    await press(w, 'Run dry-run')
    expect(w.text()).toContain('timed out')
    expect(labels(w)).toEqual(['Start over', 'Run dry-run'])
  })
})
