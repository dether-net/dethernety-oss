import { defineComponent, h, nextTick, reactive, ref, Teleport } from 'vue'
import { useFlowStore } from '@/stores/flowStore'

/**
 * The Data dialog of one item, as a view that opens it over itself sees it: in the body, as Vuetify puts a dialog, so
 * its keys never reach the view's own; focus in it once open; and its Delete going through the store, as the real one
 * does after its confirm. `editorState` says what it is open on; `resetEditor` closes it between cases.
 */
export const editorState = reactive<{ open: { action: 'edit' | 'create', itemId: string | null } | null }>({ open: null })
export const resetEditor = () => {
  editorState.open = null
}

export const DataItemEditorStub = defineComponent({
  name: 'DataItemEditor',
  emits: ['closed', 'deleting', 'deleted', 'redirect:issue', 'update:snackBar'],
  setup (_props, { emit, expose }) {
    const root = ref<HTMLElement | null>(null)
    const close = () => {
      editorState.open = null
      emit('closed', 'added')
    }
    const remove = async () => {
      const itemId = editorState.open?.itemId
      if (!itemId) return
      emit('deleting', itemId)
      if (!(await useFlowStore().deleteDataItem({ dataItemId: itemId }))) return
      editorState.open = null
      emit('deleted', itemId)
    }
    expose({
      open: async (args: { action: 'edit' | 'create', itemId: string | null }) => {
        editorState.open = { ...args }
        await nextTick()
        root.value?.focus()
      },
    })
    return () => (editorState.open
      ? h(Teleport, { to: 'body' }, h('div', {
        ref: root,
        class: 'editor-stub',
        role: 'dialog',
        tabindex: -1,
        'data-item-id': editorState.open.itemId,
        onKeydown: (event: KeyboardEvent) => {
          if (event.key === 'Escape') close()
        },
      }, [
        h('button', { class: 'editor-close', type: 'button', onClick: close }, 'Close'),
        h('button', { class: 'editor-delete', type: 'button', onClick: remove }, 'Delete'),
      ]))
      : null)
  },
})
