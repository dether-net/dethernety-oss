// @vitest-environment happy-dom
/**
 * A risk's evidence rows: a title opens its element only while the element is in the model; a gone element's title,
 * and a module's, is plain text. The signed-in user reads as "you", anyone else by the start of their id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import type { RiskEvidenceRow } from '@dethernety/dt-core'
import { useAuthStore } from '@/stores/authStore'
import { readFixture } from '@/utils/riskRegister/__tests__/riskFixtures'

vi.mock('@/composables/useFindingDisposition', () => ({ dispositionKindLabel: (kind: string) => kind }))

import RiskEvidenceList from '../RiskEvidenceList.vue'

const stubs = { 'v-btn': { template: '<button class="unlink"><slot /></button>' } }
const vuetify = createVuetify()

enableAutoUnmount(afterEach)
beforeEach(() => setActivePinia(createPinia()))

const evidenceOf = (riskId: string) => readFixture().find((r) => r.riskId === riskId)!.evidence
const mountList = (riskId: string, evidence: RiskEvidenceRow[] = evidenceOf(riskId)) =>
  mount(RiskEvidenceList, {
    props: { evidence, modelId: 'm-1', installedModules: null, busy: false },
    global: { plugins: [vuetify], stubs },
  })
const row = (w: ReturnType<typeof mountList>, key: string) => w.find(`[data-key="${key}"]`)

describe('RiskEvidenceList', () => {
  it('opens an element that is in the model from its title', async () => {
    const w = mountList('r-1')
    const open = row(w, 'element:c-1').find('button.risk-evidence-open')
    expect(open.exists()).toBe(true)
    await open.trigger('click')
    expect(w.emitted('open')).toEqual([['c-1', 'general']])
  })

  it("shows a gone element's title, and a module's, as plain text", () => {
    const gone = row(mountList('r-2'), 'element:c-2')
    expect(gone.find('button.risk-evidence-open').exists()).toBe(false)
    expect(gone.find('.risk-evidence-title').exists()).toBe(true)
    const judged = row(mountList('r-1'), 'ex:c-1:q')
    expect(judged.find('button.risk-evidence-open').exists()).toBe(false)
    expect(judged.find('.risk-evidence-title').exists()).toBe(true)
  })

  it('says who linked it: "you" for the signed-in user, the start of the id for anyone else', () => {
    const me = 'f304c8f2-f0b1-4c39-9a2e-5d1b7e0c6a11'
    const other = '7a1b2c3d-0000-4000-8000-000000000001'
    useAuthStore().setUser({ id: me, email: 'me@example.test', name: 'Me' })
    const [first, second] = evidenceOf('r-1')
    const w = mountList('r-1', [{ ...first!, linkedBy: me }, { ...second!, linkedBy: other }])
    const mine = row(w, first!.evidenceKey).find('.risk-evidence-provenance')
    expect(mine.text()).toMatch(/^linked by you on /)
    expect(mine.attributes('title')).toBeUndefined()
    const theirs = row(w, second!.evidenceKey).find('.risk-evidence-provenance')
    expect(theirs.text()).toMatch(/^linked by 7a1b2c3d… on /)
    expect(theirs.attributes('title')).toBe(other)
  })
})
