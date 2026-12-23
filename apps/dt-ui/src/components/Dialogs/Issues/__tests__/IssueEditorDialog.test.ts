// @vitest-environment happy-dom
/**
 * The issue dialog: what it links, its two modes, what it fills in, when it can save, the class's fields, a stale save,
 * failed reads and writes, focus and Esc. dt-core's clients are mocked; the stores are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import type { IssueLinkTarget } from '@dethernety/dt-core'
import { detail, issue, link } from '@/utils/issues/__tests__/issueFixtures'
import { CONDITIONAL, CONFIG, FLAW, GENERAL } from '@/utils/issues/__tests__/issueClassFixtures'
import type { IssueSubject } from '@/utils/issues/issueForm'

const dt = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  linkTargets: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  link: vi.fn(),
  classes: vi.fn(),
}))
vi.mock('@dethernety/dt-core', async (original) => {
  class Client {
    constructor() {
      return dt
    }
  }
  return { ...(await original<typeof import('@dethernety/dt-core')>()), DtIssues: Client }
})
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
const router = vi.hoisted(() => ({ push: vi.fn(), currentRoute: { value: { path: '/' } } }))
vi.mock('vue-router', async () => {
  const { ref } = await import('vue')
  router.currentRoute = ref({ path: '/issues' })
  return { useRouter: () => router }
})
const folders = vi.hoisted(() => ({ folders: [], fetchContentIndex: vi.fn() }))
vi.mock('@/stores/folderStore', () => ({ useFolderStore: () => folders }))

import IssueEditorDialog from '../IssueEditorDialog.vue'
import { useIssueEditorStore } from '@/stores/issueEditorStore'
import { useIssuesStore } from '@/stores/issuesStore'

const field = (cls: string, tag: string) => ({
  props: ['modelValue', 'errorMessages', 'label', 'hint', 'items', 'disabled'],
  emits: ['update:modelValue'],
  template:
    `<div class="${cls}" :data-value="String(modelValue)"><label>{{ label }}</label>` +
    `<${tag} :disabled="disabled" :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />` +
    '<span class="err">{{ errorMessages }}</span><span class="hint">{{ hint }}</span></div>',
})
const box = (cls = '') => ({ template: `<div class="${cls}"><slot /></div>` })
const stubs = {
  'v-dialog': {
    props: ['modelValue'],
    emits: ['after-enter'],
    mounted() {
      ;(this as unknown as { $emit: (e: string) => void }).$emit('after-enter')
    },
    template: '<div v-if="modelValue" class="dialog"><slot /></div>',
  },
  'v-card': box(),
  'v-card-title': box(),
  'v-card-text': box(),
  'v-sheet': box(),
  'v-icon': true,
  'v-spacer': true,
  'v-chip': { template: '<span class="chip"><slot /></span>' },
  'v-btn': {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
  },
  'v-textarea': field('ta', 'textarea'),
  'v-text-field': field('tf', 'input'),
  'v-select': field('v-select', 'input'),
  'v-autocomplete': field('v-autocomplete', 'input'),
  'v-expansion-panels': { props: ['modelValue'], template: '<div :data-open="JSON.stringify(modelValue)"><slot /></div>' },
  'v-expansion-panel': box(),
  'v-expansion-panel-text': box(),
  'v-list': box(),
  'v-list-item': {
    props: ['disabled', 'active'],
    emits: ['click'],
    template: '<div :data-disabled="String(!!disabled)" @click="!disabled && $emit(\'click\')"><slot /></div>',
  },
  'v-list-item-title': box(),
  'v-list-item-subtitle': box('sub'),
  'v-snackbar': { props: ['modelValue'], template: '<div v-if="modelValue" class="snack"><slot /><slot name="actions" /></div>' },
  'UnsavedChangesPrompt': {
    name: 'UnsavedChangesPrompt',
    props: ['show', 'saveLabel', 'saveBlockedReason'],
    emits: ['discard', 'keep-editing', 'save-and-close'],
    template: '<div v-if="show" class="unsaved">{{ saveLabel }}|{{ saveBlockedReason }}</div>',
  },
  'IssueClassFields': { name: 'IssueClassFields', props: ['form', 'values'], emits: ['update:values'], template: '<div class="class-fields">{{ values }}</div>' },
}

const vuetify = createVuetify()
const coded = (code: string) => Object.assign(new Error('refused'), { code })
const deferred = <T>() => {
  let resolve: (v: T) => void = () => {}
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

const subject: IssueSubject = { finding: { id: 'x-1', name: 'weak_tls' }, element: { id: 'c-1', name: 'Web server' }, modelId: 'm-1' }
const found = (over: Partial<IssueLinkTarget> = {}): IssueLinkTarget =>
  ({ id: 'x-1', kind: 'exposure', name: 'weak_tls', parentKind: 'component', parentId: 'c-1', parentName: 'Web server', score: 7.5, models: [], ...over }) as IssueLinkTarget
const ELEMENT = found({ id: 'c-1', kind: 'component', name: 'Web server', parentKind: null, parentId: null, parentName: null, score: null })
const listOf = (...issues: ReturnType<typeof issue>[]) => ({ issues, truncated: false, limit: 2000 })

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  folders.fetchContentIndex.mockResolvedValue({ models: [{ id: 'm-1', name: 'Shop' }, { id: 'm-2', name: 'Billing' }], controls: [] })
  dt.classes.mockResolvedValue([FLAW, GENERAL, CONFIG])
  dt.linkTargets.mockResolvedValue([ELEMENT, found()])
  dt.list.mockResolvedValue(listOf())
  dt.detail.mockImplementation(async (id: string) => detail(issue({ id })))
  dt.create.mockResolvedValue('new-1')
})

const mountDialog = async () => {
  const w = mount(IssueEditorDialog, { attachTo: document.body, global: { plugins: [vuetify], stubs } })
  await flushPromises()
  return w
}
type W = Awaited<ReturnType<typeof mountDialog>>
const openFor = async (over: Partial<IssueSubject> = {}) => {
  const editor = useIssueEditorStore()
  const result = editor.openFor({ ...subject, ...over })
  return { w: await mountDialog(), editor, result }
}
const openNew = async (model: { id: string; name: string } | null = null) => {
  const editor = useIssueEditorStore()
  const result = editor.openNew(model)
  return { w: await mountDialog(), editor, result }
}
const openEdit = async (held = issue({ attributes: { plan: 'Old' }, issueClass: { id: FLAW.id, name: FLAW.name } })) => {
  dt.list.mockResolvedValue(listOf(held))
  await useIssuesStore().fetchAll()
  const editor = useIssueEditorStore()
  const result = editor.openEdit(held.id)
  return { w: await mountDialog(), editor, result, held }
}
const input = (w: W, cls: string) => w.find(`.${cls} input, .${cls} textarea`)
const valueOf = (w: W, cls: string) => (input(w, cls).element as HTMLInputElement).value
const saveButton = (w: W) => w.find('.issue-dialog-save')
const blocked = (w: W) => w.find('.issue-dialog-blocked').text()
const error = (w: W) => w.find('.issue-dialog-error').text()
const click = async (w: W, selector: string) => {
  await w.find(selector).trigger('click')
  await flushPromises()
}
const choose = async (w: W, cls: string, value: unknown) => {
  await (w.findComponent(`.${cls}`) as unknown as { vm: { $emit: (e: string, v: unknown) => void } }).vm.$emit('update:modelValue', value)
  await flushPromises()
}
const classFields = (w: W) => w.findComponent({ name: 'IssueClassFields' })
const setFields = async (w: W, values: Record<string, unknown>) => {
  classFields(w).vm.$emit('update:values', values)
  await flushPromises()
}
const toLinkMode = (w: W) => click(w, '.issue-dialog-mode button:nth-child(2)')
const choices = (w: W) => w.findAll('.issue-dialog-choice')

describe('a new issue raised on a finding', () => {
  it('has its name filled in and selected, and says what it links with the score as a fact', async () => {
    const { w } = await openFor()
    expect(valueOf(w, 'issue-dialog-name')).toBe('Weak tls on Web server')
    const name = input(w, 'issue-dialog-name').element as HTMLInputElement
    expect(document.activeElement).toBe(name)
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, name.value.length])
    expect(dt.linkTargets).toHaveBeenCalledWith(['x-1', 'c-1'])
    expect(w.find('.issue-dialog-links').text()).toContain('Links to weak tls')
    expect(w.find('.issue-dialog-links').text()).toContain('Exposure on Web server')
    expect(w.find('.issue-dialog-score').text()).toBe('Exposure score (CVSS-like): 7.5. For reference only; it does not set the severity.')
    expect(w.find('.issue-dialog-severity').attributes('data-value')).toBe('null')
    expect(w.find('.issue-dialog-details').attributes('data-open')).toBe('[]')
  })

  it('creates it with its one link, once, and offers View in Issues', async () => {
    const { w, editor, result } = await openFor()
    const answer = deferred<string>()
    dt.create.mockReturnValue(answer.promise)
    expect(dt.create).not.toHaveBeenCalled()
    void saveButton(w).trigger('click')
    void saveButton(w).trigger('click')
    await flushPromises()
    expect(dt.create).toHaveBeenCalledTimes(1)
    expect(dt.create).toHaveBeenCalledWith({ classId: GENERAL.id, name: 'Weak tls on Web server', targetIds: ['x-1'] })
    // Nothing closes it while it saves.
    await click(w, '.issue-dialog-cancel')
    expect(editor.show).toBe(true)
    answer.resolve('new-1')
    await flushPromises()
    expect(editor.show).toBe(false)
    expect(await result).toEqual({ done: 'created', issueId: 'new-1', name: 'Weak tls on Web server' })
    expect(w.find('.snack').text()).toContain('"Weak tls on Web server" created.')
    await click(w, '.snack button')
    expect(router.push).toHaveBeenCalledWith({ name: 'issues', query: { issue: 'new-1' } })
  })

  it('links the element when the finding is not found, and says so', async () => {
    dt.linkTargets.mockResolvedValue([ELEMENT])
    const { w } = await openFor()
    expect(w.find('.issue-dialog-instead').text()).toBe('The finding is not in the model, so its element is linked instead.')
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[0]![0].targetIds).toEqual(['c-1'])
  })

  it('says when nothing was found, and creates without a link', async () => {
    dt.linkTargets.mockResolvedValue([])
    const { w } = await openFor()
    expect(w.find('.issue-dialog-links').text()).toBe('Nothing to link was found.')
    expect(blocked(w)).toBe('The issue will have no link.')
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[0]![0]).not.toHaveProperty('targetIds')
  })

  it('says when the lookup failed, links nothing on its own, and can look again', async () => {
    dt.linkTargets.mockRejectedValueOnce(coded('NETWORK'))
    const { w } = await openFor()
    expect(w.find('.issue-dialog-lookup-failed').text()).toBe("Couldn't look up what to link.")
    expect(blocked(w)).toBe('The issue will have no link.')
    expect(saveButton(w).attributes('aria-describedby')).toBe(w.find('.issue-dialog-blocked').attributes('id'))
    await click(w, '.issue-dialog-lookup-retry')
    expect(w.find('.issue-dialog-links').text()).toContain('Links to weak tls')
    expect(blocked(w)).toBe('')

    dt.linkTargets.mockRejectedValueOnce(coded('NETWORK'))
    void useIssueEditorStore().openFor(subject)
    await flushPromises()
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[0]![0]).not.toHaveProperty('targetIds')
  })

  it('waits for the lookup before it can create', async () => {
    dt.linkTargets.mockReturnValue(new Promise(() => {}))
    const { w } = await openFor()
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    expect(blocked(w)).toBe('Looking up what to link…')
  })

  it('looks again when what it links was deleted meanwhile, and keeps what was typed', async () => {
    const { w, editor } = await openFor()
    dt.create.mockRejectedValueOnce(coded('ISSUE_TARGET_NOT_FOUND'))
    dt.linkTargets.mockResolvedValue([ELEMENT])
    await input(w, 'issue-dialog-name').setValue('My name')
    await click(w, '.issue-dialog-save')
    expect(editor.show).toBe(true)
    expect(error(w)).toBe('That no longer exists, so it cannot be linked.')
    expect(w.find('.issue-dialog-instead').exists()).toBe(true)
    expect(valueOf(w, 'issue-dialog-name')).toBe('My name')
  })

  describe('what is there already', () => {
    const status = (w: W) => w.find('.issue-dialog-existing [role="status"]').text()
    const onElement = issue({ id: 'i-2', links: [link({ targetId: 'c-1' })] })
    const onFinding = issue({ id: 'i-3', name: 'Turn on TLS', links: [link({ targetId: 'x-1' })] })

    it('is the unfinished issue on this very finding, by name, or how many there are', async () => {
      dt.list.mockResolvedValue(listOf(onElement, onFinding))
      const { w } = await openFor()
      expect(status(w)).toBe('This finding already has an unfinished issue: "Turn on TLS".')
      dt.list.mockResolvedValue(listOf(onFinding, { ...onFinding, id: 'i-4' }))
      await useIssuesStore().fetchAll()
      await flushPromises()
      expect(status(w)).toBe('This finding already has 2 unfinished issues.')
    })

    it("is else the count on the exposure's element, with the way to them", async () => {
      dt.list.mockResolvedValue(listOf(onElement))
      const { w } = await openFor()
      expect(status(w)).toBe("1 unfinished issue already on this exposure's element.")
      await click(w, '.issue-dialog-to-existing')
      expect(choices(w)).toHaveLength(1)
    })

    it('is the count on the element when it was raised there', async () => {
      dt.list.mockResolvedValue(listOf(onElement))
      const { w } = await openFor({ finding: null })
      expect(status(w)).toBe('1 unfinished issue already on this element.')
    })

    it('is announced from an element that is always there, also when it could not be read', async () => {
      const { w } = await openFor()
      expect(w.find('.issue-dialog-existing [role="status"]').exists()).toBe(true)
      expect(status(w)).toBe('')
      w.unmount()
      setActivePinia(createPinia())
      dt.list.mockRejectedValueOnce(coded('NETWORK'))
      const failed = await openFor()
      expect(status(failed.w)).toBe("Couldn't check for existing issues.")
      dt.list.mockResolvedValue(listOf(onFinding))
      await click(failed.w, '.issue-dialog-check-again')
      expect(status(failed.w)).toContain('Turn on TLS')
      expect(failed.w.find('.issue-dialog-check-again').exists()).toBe(false)
    })
  })

  it('says that this user may not create issues', async () => {
    const { w } = await openFor()
    dt.create.mockRejectedValueOnce(coded('FORBIDDEN'))
    await click(w, '.issue-dialog-save')
    expect(error(w)).toBe("You don't have permission to create issues.")
  })
})

describe('adding to an existing issue', () => {
  const issues = [
    issue({ id: 'rest', name: 'Rest', models: [], links: [] }),
    issue({ id: 'model', name: 'Model', links: [] }),
    issue({ id: 'linked', name: 'Linked', links: [link({ targetId: 'x-1' })] }),
    issue({ id: 'closed', name: 'Closed', status: 'closed', links: [link()] }),
  ]

  it("lists the element's unfinished issues first, then the model's, then the rest; a linked one cannot be chosen", async () => {
    dt.list.mockResolvedValue(listOf(...issues))
    const { w } = await openFor()
    await toLinkMode(w)
    expect(choices(w).map((c) => c.attributes('data-issue'))).toEqual(['linked', 'model', 'rest'])
    expect(choices(w)[0]!.attributes('data-disabled')).toBe('true')
    expect(choices(w)[0]!.text()).toContain('Already linked to weak tls')
    expect(blocked(w)).toBe('Choose an issue to add to.')
    expect(saveButton(w).attributes('disabled')).toBeDefined()
  })

  it('adds the link to the chosen issue and offers View in Issues', async () => {
    dt.list.mockResolvedValue(listOf(...issues))
    dt.link.mockResolvedValue(true)
    const { w, result } = await openFor()
    await toLinkMode(w)
    await choices(w)[1]!.trigger('click')
    expect(dt.link).not.toHaveBeenCalled()
    await click(w, '.issue-dialog-save')
    expect(dt.link).toHaveBeenCalledWith('model', ['x-1'])
    expect(dt.create).not.toHaveBeenCalled()
    expect(await result).toEqual({ done: 'linked', issueId: 'model', name: 'Model' })
    expect(w.find('.snack').text()).toContain('Added to "Model".')
  })

  it('drops a choice that a search hides, or that turns out to be linked', async () => {
    dt.list.mockResolvedValue(listOf(...issues))
    const { w } = await openFor()
    await toLinkMode(w)
    await choices(w)[1]!.trigger('click')
    expect(blocked(w)).toBe('')
    await input(w, 'issue-dialog-search').setValue('rest')
    await input(w, 'issue-dialog-search').setValue('')
    expect(blocked(w)).toBe('Choose an issue to add to.')
    expect(saveButton(w).attributes('disabled')).toBeDefined()

    await choices(w)[1]!.trigger('click')
    dt.list.mockResolvedValue(listOf({ ...issues[1]!, links: [link({ targetId: 'x-1' })] }))
    await useIssuesStore().fetchAll()
    await flushPromises()
    expect(blocked(w)).toBe('Choose an issue to add to.')
  })

  it('keeps the form of the new issue while the other mode shows', async () => {
    const { w } = await openFor()
    await input(w, 'issue-dialog-description').setValue('Typed')
    await toLinkMode(w)
    await click(w, '.issue-dialog-mode button:nth-child(1)')
    expect(valueOf(w, 'issue-dialog-description')).toBe('Typed')
  })

  it('never takes a failed read for "no unfinished issues", and searches', async () => {
    dt.list.mockRejectedValueOnce(coded('NETWORK'))
    const { w } = await openFor()
    await toLinkMode(w)
    expect(w.find('.issue-dialog-list-failed').text()).toContain("Couldn't load issues.")
    expect(w.find('.issue-dialog-list-empty').exists()).toBe(false)
    dt.list.mockResolvedValue(listOf(...issues))
    await click(w, '.issue-dialog-list-failed button')
    await input(w, 'issue-dialog-search').setValue('rest')
    expect(choices(w).map((c) => c.attributes('data-issue'))).toEqual(['rest'])
    await input(w, 'issue-dialog-search').setValue('nowhere')
    expect(w.find('.issue-dialog-list-empty').text()).toBe('No issue matches.')
  })

  it('offers nothing to add when the lookup failed', async () => {
    dt.list.mockResolvedValue(listOf(...issues))
    dt.linkTargets.mockRejectedValue(coded('NETWORK'))
    const { w } = await openFor()
    await toLinkMode(w)
    await choices(w)[0]!.trigger('click')
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    expect(blocked(w)).toBe("Couldn't look up what to link.")
  })

  it('says when the chosen issue is gone, until another is chosen', async () => {
    dt.list.mockResolvedValue(listOf(...issues))
    dt.link.mockResolvedValue(false)
    dt.detail.mockResolvedValue(null)
    const { w } = await openFor()
    await toLinkMode(w)
    await choices(w)[1]!.trigger('click')
    await click(w, '.issue-dialog-save')
    expect(error(w)).toBe('This issue no longer exists.')
    await choices(w).at(-1)!.trigger('click')
    expect(error(w)).toBe('')
  })
})

describe('a new issue from the page', () => {
  it('starts empty but for the filtered model, which it links; the page tells the outcome', async () => {
    const { w, result } = await openNew({ id: 'm-2', name: 'Billing' })
    expect(w.find('.issue-dialog-mode').exists()).toBe(false)
    expect(w.find('.issue-dialog-model').attributes('data-value')).toBe('m-2')
    expect(document.activeElement).toBe(input(w, 'issue-dialog-name').element)
    expect(w.find('.issue-dialog-dirty').exists()).toBe(false)
    expect(blocked(w)).toBe('Create needs: Name')
    await input(w, 'issue-dialog-name').setValue(' Patch it ')
    await click(w, '.issue-dialog-save')
    expect(dt.create).toHaveBeenCalledWith({ classId: GENERAL.id, name: 'Patch it', targetIds: ['m-2'] })
    expect(await result).toEqual({ done: 'created', issueId: 'new-1', name: 'Patch it' })
    expect(w.find('.snack').exists()).toBe(false)
  })

  it('tells the outcome itself when the user has left the page meanwhile', async () => {
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    router.currentRoute.value = { path: '/risks' }
    await flushPromises()
    await click(w, '.issue-dialog-save')
    expect(w.find('.snack').text()).toContain('"Patch it" created.')
    router.currentRoute.value = { path: '/issues' }
  })

  it('drops a model that was deleted, says so, and reads the models again', async () => {
    const { w, editor } = await openNew({ id: 'm-2', name: 'Billing' })
    await input(w, 'issue-dialog-name').setValue('Patch it')
    dt.create.mockRejectedValueOnce(coded('ISSUE_TARGET_NOT_FOUND'))
    folders.fetchContentIndex.mockResolvedValue({ models: [{ id: 'm-1', name: 'Shop' }], controls: [] })
    await click(w, '.issue-dialog-save')
    expect(editor.show).toBe(true)
    expect(error(w)).toBe('The chosen model no longer exists. Choose another one or leave it empty.')
    expect(w.find('.issue-dialog-model').attributes('data-value')).toBe('null')
    const items = (w.findComponent('.issue-dialog-model') as unknown as { props: (n: string) => { value: string }[] }).props('items')
    expect(items.map((m) => m.value)).toEqual(['m-1'])
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[1]![0]).not.toHaveProperty('targetIds')
  })

  it('needs no model, and says when the models cannot be read', async () => {
    folders.fetchContentIndex.mockResolvedValue(null)
    const { w } = await openNew()
    expect(w.find('.issue-dialog-models-failed').text()).toContain("Couldn't load the models.")
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[0]![0]).not.toHaveProperty('targetIds')
  })

  it('sends the severity, owner, due date and address given, and blocks on one the server would refuse', async () => {
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await choose(w, 'issue-dialog-severity', 'high')
    await input(w, 'issue-dialog-owner').setValue('Ann')
    await input(w, 'issue-dialog-due').setValue('2027-01-15')
    await input(w, 'issue-dialog-url').setValue('tracker/1')
    expect(blocked(w)).toBe('Fix: External link')
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    await input(w, 'issue-dialog-url').setValue('https://tracker.example/1')
    await click(w, '.issue-dialog-save')
    expect(dt.create).toHaveBeenCalledWith({
      classId: GENERAL.id, name: 'Patch it', severity: 'high', owner: 'Ann', dueDate: '2027-01-15', externalUrl: 'https://tracker.example/1',
    })
  })
})

describe('the class of a new issue', () => {
  it('is the General one to begin with, and none without one', async () => {
    const { w } = await openNew()
    expect(w.find('.issue-dialog-class').attributes('data-value')).toBe(GENERAL.id)
    expect(w.find('.issue-dialog-class .hint').text()).toBe('Work that fits no other class.')
    expect(classFields(w).exists()).toBe(false)
    w.unmount()
    setActivePinia(createPinia())
    dt.classes.mockResolvedValue([FLAW])
    const other = await openNew()
    expect(other.w.find('.issue-dialog-class').attributes('data-value')).toBe('null')
    expect(blocked(other.w)).toBe('Create needs: Class, Name')
  })

  it('says when the classes cannot be read, offers no empty list, and reads them again', async () => {
    dt.classes.mockRejectedValueOnce(coded('NETWORK'))
    const { w } = await openNew()
    expect(w.find('.issue-dialog-classes-failed').text()).toContain("Couldn't load the issue classes.")
    expect(w.find('.issue-dialog-class').exists()).toBe(false)
    await click(w, '.issue-dialog-classes-failed button')
    expect(w.find('.issue-dialog-class').attributes('data-value')).toBe(GENERAL.id)
    expect(w.find('.issue-dialog-dirty').exists()).toBe(false)
  })

  it('is none that its module no longer has, neither offered nor chosen to begin with', async () => {
    dt.classes.mockResolvedValue([{ ...GENERAL, module: null, template: '' }, FLAW])
    const { w } = await openNew()
    expect((w.findComponent('.issue-dialog-class') as unknown as { props: (name: string) => { title: string }[] }).props('items').map((i) => i.title)).toEqual([FLAW.name])
    expect(w.find('.issue-dialog-class').attributes('data-value')).toBe('null')
    // Its fields can never be read: opening again does not ask for them.
    void useIssueEditorStore().openNew()
    await flushPromises()
    expect(dt.classes).toHaveBeenCalledTimes(1)
  })

  it('says when there are none', async () => {
    dt.classes.mockResolvedValue([])
    const { w } = await openNew()
    expect(w.find('.issue-dialog-class .hint').text()).toBe('No module provides an issue class.')
  })

  it('is read once, when the dialog first opens', async () => {
    const w = await mountDialog()
    expect(dt.classes).not.toHaveBeenCalled()
    void useIssueEditorStore().openNew()
    await flushPromises()
    void useIssueEditorStore().openNew()
    await flushPromises()
    expect(dt.classes).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('is still offered when its fields could not be loaded, beside the others, and is read again at the next open', async () => {
    dt.classes.mockResolvedValue([{ ...FLAW, template: '' }, GENERAL, CONFIG])
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await choose(w, 'issue-dialog-class', FLAW.id)
    expect(w.find('.issue-dialog-broken').text()).toBe("This class's own fields couldn't be loaded.")
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
    await choose(w, 'issue-dialog-class', CONFIG.id)
    expect(classFields(w).exists()).toBe(true)
    dt.classes.mockResolvedValue([FLAW, GENERAL, CONFIG])
    void useIssueEditorStore().openNew()
    await flushPromises()
    await choose(w, 'issue-dialog-class', FLAW.id)
    expect(classFields(w).exists()).toBe(true)
  })

  it('names the fields that cannot be edited here, and blocks on an object in one that can', async () => {
    dt.classes.mockResolvedValue([CONDITIONAL, GENERAL])
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await choose(w, 'issue-dialog-class', CONDITIONAL.id)
    expect(w.find('.issue-dialog-uneditable').text()).toBe("Can't be edited here: Hosts.")
    await setFields(w, { address: { a: 1 } })
    expect(blocked(w)).toBe('Fix: Public address')
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    await setFields(w, { address: '10.0.0.1' })
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[0]![0].attributes).toEqual({ address: '10.0.0.1' })
  })

  it('keeps what was typed when it changes, says what the new class does not use, and sends only what it does', async () => {
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await choose(w, 'issue-dialog-class', FLAW.id)
    await setFields(w, { flawType: 'trust', plan: 'Move it' })
    await choose(w, 'issue-dialog-class', CONFIG.id)
    expect(classFields(w).props('values')).toEqual({ plan: 'Move it' })
    expect(w.find('.issue-dialog-unused').text()).toBe('Will not be saved, because this class has no such field: Flaw type. Choose the earlier class to get it back.')
    await choose(w, 'issue-dialog-class', FLAW.id)
    expect(classFields(w).props('values')).toEqual({ flawType: 'trust', plan: 'Move it' })
    expect(w.find('.issue-dialog-unused').exists()).toBe(false)
    await choose(w, 'issue-dialog-class', CONFIG.id)
    await click(w, '.issue-dialog-save')
    expect(dt.create.mock.calls[0]![0]).toMatchObject({ classId: CONFIG.id, attributes: { plan: 'Move it' } })
  })

  it('does not block on an unanswered recommended field, and blocks on a value its schema refuses', async () => {
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await choose(w, 'issue-dialog-class', FLAW.id)
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
    await setFields(w, { effort: 0 })
    expect(blocked(w)).toBe('Fix: Effort')
    expect(saveButton(w).attributes('disabled')).toBeDefined()
    await setFields(w, {})
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
  })

  it('must be chosen again when it was removed meanwhile', async () => {
    const { w } = await openNew()
    await input(w, 'issue-dialog-name').setValue('Patch it')
    await choose(w, 'issue-dialog-class', FLAW.id)
    dt.create.mockRejectedValueOnce(coded('ISSUE_CLASS_NOT_FOUND'))
    dt.classes.mockResolvedValue([GENERAL, CONFIG])
    await click(w, '.issue-dialog-save')
    expect(error(w)).toBe('That class no longer exists. Choose another one.')
    expect(blocked(w)).toBe('Create needs: Class')
  })

  describe('when one is suggested', () => {
    const DESIGN = { ...FLAW, category: 'Design' }
    const classOf = (w: W) => w.find('.issue-dialog-class').attributes('data-value')
    beforeEach(() => dt.classes.mockResolvedValue([GENERAL, CONFIG, DESIGN]))

    it('is that one, with its fields filled in, and nothing counts as typed', async () => {
      const { w } = await openFor({ suggested: { category: 'Design', fields: { flawType: 'trust' } } })
      expect(classOf(w)).toBe(DESIGN.id)
      expect(classFields(w).props('values')).toEqual({ flawType: 'trust' })
      expect(w.find('.issue-dialog-dirty').exists()).toBe(false)
      await click(w, '.issue-dialog-save')
      expect(dt.create.mock.calls[0]![0]).toMatchObject({ classId: DESIGN.id, attributes: { flawType: 'trust' } })
    })

    it('leaves out a value the class refuses or has no field for', async () => {
      const { w } = await openFor({ suggested: { category: 'Design', fields: { flawType: 'later', other: 'x', plan: 'Move it' } } })
      expect(classFields(w).props('values')).toEqual({ plan: 'Move it' })
      expect(saveButton(w).attributes('disabled')).toBeUndefined()
    })

    it('is the General one when there is none of that category', async () => {
      const { w } = await openFor({ suggested: { category: 'Later', fields: { flawType: 'trust' } } })
      expect(classOf(w)).toBe(GENERAL.id)
      await click(w, '.issue-dialog-save')
      expect(dt.create.mock.calls[0]![0].attributes).toBeUndefined()
    })

    it('can be changed, without a word about a value nobody typed', async () => {
      const { w } = await openFor({ suggested: { category: 'Design', fields: { flawType: 'trust' } } })
      await choose(w, 'issue-dialog-class', CONFIG.id)
      expect(w.find('.issue-dialog-unused').exists()).toBe(false)
      await click(w, '.issue-dialog-save')
      expect(dt.create.mock.calls[0]![0].classId).toBe(CONFIG.id)
      expect(dt.create.mock.calls[0]![0].attributes).toBeUndefined()
    })

    it('is not carried over to the next open', async () => {
      const { w, editor } = await openFor({ suggested: { category: 'Design', fields: { flawType: 'trust' } } })
      void editor.openFor(subject)
      await flushPromises()
      expect(classOf(w)).toBe(GENERAL.id)
    })
  })
})

describe('editing an issue', () => {
  it('shows its class without a choice, opens Details, and saves only what changed at its revision', async () => {
    dt.update.mockResolvedValue(true)
    const { w, result, held } = await openEdit()
    expect(w.find('.issue-dialog-class-fixed').text()).toContain('Class: Design Flaw')
    expect(w.find('.issue-dialog-class').exists()).toBe(false)
    expect(w.find('.issue-dialog-details').attributes('data-open')).toBe('[0]')
    expect(blocked(w)).toBe('Nothing has changed.')
    await input(w, 'issue-dialog-owner').setValue('Ann')
    await setFields(w, { plan: 'New' })
    await click(w, '.issue-dialog-save')
    expect(dt.update).toHaveBeenCalledWith(held.id, held.rev, { owner: 'Ann', attributes: { plan: 'New' } })
    expect(await result).toEqual({ done: 'saved', issueId: held.id, name: held.name })
    expect(w.find('.snack').exists()).toBe(false)
  })

  it('opens clean when the stored text ends in white space', async () => {
    const { w } = await openEdit(issue({ name: 'Patch it ', description: 'Two lines\n', issueClass: { id: FLAW.id, name: FLAW.name } }))
    expect(blocked(w)).toBe('Nothing has changed.')
    expect(w.find('.issue-dialog-dirty').exists()).toBe(false)
  })

  describe('with a stored value the class no longer accepts', () => {
    const held = (attributes: Record<string, string | number>) => issue({ attributes, issueClass: { id: FLAW.id, name: FLAW.name } })

    it('says so and can be saved without changing it, but not with another wrong one', async () => {
      const { w } = await openEdit(held({ effort: 0, plan: 'Old' }))
      dt.update.mockResolvedValue(true)
      const note = 'Effort: the stored value is no longer accepted by this class. You can save without changing it.'
      expect(w.find('.issue-dialog-not-accepted').text()).toBe(note)
      await setFields(w, { effort: -1, plan: 'New' })
      expect(w.find('.issue-dialog-not-accepted').exists()).toBe(false)
      expect(blocked(w)).toBe('Fix: Effort')
      await setFields(w, { effort: 0, plan: 'New' })
      expect(w.find('.issue-dialog-not-accepted').text()).toBe(note)
      await click(w, '.issue-dialog-save')
      expect(dt.update.mock.calls[0]![2]).toEqual({ attributes: { effort: 0, plan: 'New' } })
    })

    it('blocks on stored control characters only when the fields are sent', async () => {
      const { w } = await openEdit(held({ plan: `a${String.fromCodePoint(1)}b` }))
      await input(w, 'issue-dialog-owner').setValue('Ann')
      expect(saveButton(w).attributes('disabled')).toBeUndefined()
      await setFields(w, { plan: `a${String.fromCodePoint(1)}b`, effort: 2 })
      expect(blocked(w)).toBe('Fix: Plan')
    })
  })

  it('still edits an issue of a class its module no longer has, with its fields when they can be read', async () => {
    dt.update.mockResolvedValue(true)
    dt.classes.mockResolvedValue([{ ...FLAW, module: null }, GENERAL])
    const { w } = await openEdit()
    expect(classFields(w).props('values')).toEqual({ plan: 'Old' })
    await setFields(w, { plan: 'New' })
    await click(w, '.issue-dialog-save')
    expect(dt.update.mock.calls[0]![2]).toEqual({ attributes: { plan: 'New' } })
    w.unmount()
    setActivePinia(createPinia())
    dt.classes.mockResolvedValue([{ ...FLAW, module: null, template: '' }, GENERAL])
    const unread = await openEdit()
    await input(unread.w, 'issue-dialog-owner').setValue('Ann')
    await click(unread.w, '.issue-dialog-save')
    expect(dt.update.mock.calls[1]![2]).toEqual({ owner: 'Ann' })
  })

  it('keeps the values of a class that no longer exists, and says so', async () => {
    dt.update.mockResolvedValue(true)
    const { w } = await openEdit(issue({ attributes: { plan: 'Old' }, issueClass: { id: null, name: 'Design Flaw' } }))
    expect(w.find('.issue-dialog-class-fixed').text()).toContain('This class no longer exists.')
    await input(w, 'issue-dialog-owner').setValue('Ann')
    await click(w, '.issue-dialog-save')
    expect(dt.update.mock.calls[0]![2]).toEqual({ owner: 'Ann' })
  })

  it('reads an issue the list does not hold; says when it is gone, and when it cannot be read', async () => {
    const editor = useIssueEditorStore()
    void editor.openEdit('i-9')
    const w = await mountDialog()
    expect(valueOf(w, 'issue-dialog-name')).toBe('Patch the web server')
    dt.detail.mockResolvedValue(null)
    void editor.openEdit('i-8')
    await flushPromises()
    expect(error(w)).toBe('This issue no longer exists.')
    dt.detail.mockRejectedValue(coded('NETWORK'))
    void editor.openEdit('i-7')
    await flushPromises()
    expect(error(w)).toContain("Couldn't read this issue again.")
    dt.detail.mockImplementation(async (id: string) => detail(issue({ id })))
    await click(w, '.issue-dialog-reload')
    expect(valueOf(w, 'issue-dialog-name')).toBe('Patch the web server')
  })
})

describe('a stale save', () => {
  const stale = async (fresh: Parameters<typeof issue>[0]) => {
    const opened = await openEdit()
    dt.update.mockResolvedValueOnce(false)
    dt.detail.mockImplementation(async () => detail(issue({ ...opened.held, rev: 2, ...fresh })))
    await input(opened.w, 'issue-dialog-owner').setValue('Ann')
    await click(opened.w, '.issue-dialog-save')
    expect(error(opened.w)).toBe('Someone else changed this issue. Reload to get the latest version; your changes are kept.')
    expect(valueOf(opened.w, 'issue-dialog-owner')).toBe('Ann')
    // Nothing can be saved on the old version.
    expect(saveButton(opened.w).attributes('disabled')).toBeDefined()
    expect(saveButton(opened.w).attributes('aria-describedby')).toBe(opened.w.find('.issue-dialog-error').attributes('id'))
    await click(opened.w, '.issue-dialog-reload')
    expect(document.activeElement).toBe(input(opened.w, 'issue-dialog-name').element)
    expect(saveButton(opened.w).attributes('disabled')).toBeUndefined()
    return opened
  }

  it("brings in the other person's changes, keeps this user's, and saves on the latest revision", async () => {
    const { w, held } = await stale({ description: 'Theirs' })
    expect(valueOf(w, 'issue-dialog-description')).toBe('Theirs')
    expect(valueOf(w, 'issue-dialog-owner')).toBe('Ann')
    expect(w.find('.issue-dialog-reloaded').text()).toBe('Latest version loaded. Your changes are kept.')
    dt.update.mockResolvedValueOnce(true)
    await click(w, '.issue-dialog-save')
    expect(dt.update).toHaveBeenLastCalledWith(held.id, 2, { owner: 'Ann' })
  })

  it('names a field changed on both sides', async () => {
    const { w } = await stale({ owner: 'Bob' })
    expect(valueOf(w, 'issue-dialog-owner')).toBe('Ann')
    expect(w.find('.issue-dialog-reloaded').text()).toContain('Someone else also changed: Owner.')
  })

  it('keeps Reload and the form when the latest version cannot be read', async () => {
    const { w } = await openEdit()
    dt.update.mockResolvedValueOnce(false)
    await input(w, 'issue-dialog-owner').setValue('Ann')
    await click(w, '.issue-dialog-save')
    dt.detail.mockRejectedValue(coded('NETWORK'))
    await click(w, '.issue-dialog-reload')
    expect(error(w)).toContain("Couldn't read this issue again.")
    expect(w.find('.issue-dialog-reload').exists()).toBe(true)
    expect(valueOf(w, 'issue-dialog-owner')).toBe('Ann')
  })
})

describe('closing', () => {
  it('closes at once when nothing was typed, and asks when something was', async () => {
    const first = await openNew()
    await click(first.w, '.issue-dialog-cancel')
    expect(await first.result).toBeNull()

    void first.editor.openNew()
    await flushPromises()
    await input(first.w, 'issue-dialog-name').setValue('Typed')
    expect(first.w.find('.issue-dialog-dirty').exists()).toBe(true)
    await first.w.find('.dialog').trigger('keydown', { key: 'Escape' })
    expect(first.editor.show).toBe(true)
    expect(first.w.find('.unsaved').text()).toBe('Create & Close|')
    first.w.findComponent({ name: 'UnsavedChangesPrompt' }).vm.$emit('keep-editing')
    await flushPromises()
    expect(valueOf(first.w, 'issue-dialog-name')).toBe('Typed')
    await click(first.w, '.issue-dialog-cancel')
    first.w.findComponent({ name: 'UnsavedChangesPrompt' }).vm.$emit('discard')
    await flushPromises()
    expect(first.editor.show).toBe(false)
    expect(dt.create).not.toHaveBeenCalled()
  })

  it('leaves Esc to an open list of choices', async () => {
    const { w, editor } = await openNew()
    const select = w.find('.issue-dialog-class')
    select.element.classList.add('v-select--active-menu')
    await select.find('input').trigger('keydown', { key: 'Escape' })
    expect(editor.show).toBe(true)
    select.element.classList.remove('v-select--active-menu')
    await select.find('input').trigger('keydown', { key: 'Escape' })
    expect(editor.show).toBe(false)
  })

  it('starts over at every open, and drops an answer for what it showed before', async () => {
    const late = deferred<IssueLinkTarget[]>()
    dt.linkTargets.mockReturnValueOnce(late.promise)
    const { w, editor } = await openFor()
    await input(w, 'issue-dialog-name').setValue('Typed')
    editor.close()
    void editor.openFor({ ...subject, finding: null })
    await flushPromises()
    expect(valueOf(w, 'issue-dialog-name')).toBe('')
    late.resolve([found()])
    await flushPromises()
    expect(w.find('.issue-dialog-links').text()).toContain('Links to Web server')
  })
})
