<script setup lang="ts">
  // Deletes a class its module no longer has, for good, with everything that uses it. It says what goes and what is left
  // damaged, asks for the class name where something uses the class, and refuses more than the server takes at once.
  import { computed, ref, useId, watch } from 'vue'
  import type { TypeCount } from '@dethernety/dt-core'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import { useModulesStore } from '@/stores/modulesStore'

  interface TargetClass {
    id: string
    name: string
    kind: string
    incomingInstanceCount: number
    incomingInstancesByType: TypeCount[]
  }

  const props = defineProps<{ show: boolean, targetClass: TargetClass | null }>()
  const emit = defineEmits<{ close: [], deleted: [] }>()

  /** The most the server deletes with a class (CASCADE_HARD_LIMIT in dt-ws). */
  const MOST_AT_ONCE = 1000

  // What uses a class, by its label: for one and for several, with what else is lost. The server deletes only the
  // elements themselves, so what hangs on them is left behind. `keep` is how to save them from it: an element has one
  // class, which another one replaces, but a control can have several, so the class has to be taken off it.
  interface Users { one: string, many: string, lossOfOne?: string, lossOfMany?: string, keep?: 'change' | 'remove' }
  const USERS: Record<string, Users> = {
    Component: {
      one: 'component',
      many: 'components',
      lossOfOne: 'Its data flows stay, with one end missing.',
      lossOfMany: 'Their data flows stay, with one end missing.',
      keep: 'change',
    },
    DataFlow: { one: 'data flow', many: 'data flows', keep: 'change' },
    SecurityBoundary: {
      one: 'boundary',
      many: 'boundaries',
      lossOfOne: 'What is inside it is lost from the model too.',
      lossOfMany: 'What is inside them is lost from the model too.',
      keep: 'change',
    },
    Data: { one: 'data item', many: 'data items', keep: 'change' },
    Control: { one: 'control', many: 'controls', keep: 'remove' },
    Analysis: {
      one: 'analysis',
      many: 'analyses',
      lossOfOne: 'Its results are lost with it.',
      lossOfMany: 'Their results are lost with them.',
    },
    Issue: {
      one: 'issue',
      many: 'issues',
      lossOfOne: 'Its notes and links are deleted with it.',
      lossOfMany: 'Their notes and links are deleted with them.',
    },
  }
  const UNKNOWN: Users = { one: 'thing', many: 'things' }

  const modulesStore = useModulesStore()
  const titleId = useId()

  const typed = ref('')
  const deleting = ref(false)
  const error = ref('')
  watch(() => props.show, () => {
    typed.value = ''
    deleting.value = false
    error.value = ''
  })

  const total = computed(() => props.targetClass?.incomingInstanceCount ?? 0)
  const users = computed(() => {
    const types = props.targetClass?.incomingInstancesByType ?? []
    return (types.length === 1 && USERS[types[0].type]) || UNKNOWN
  })
  const usersText = computed(() => `${total.value.toLocaleString('en')} ${total.value === 1 ? users.value.one : users.value.many}`)
  const loss = computed(() => (total.value === 1 ? users.value.lossOfOne : users.value.lossOfMany))
  const keepText = computed(() => {
    const { one, many, keep } = users.value
    if (!keep) return ''
    const [thing, them] = total.value === 1 ? [one, 'it'] : [many, 'them']
    return `To keep the ${thing}, ${keep === 'change' ? `give ${them} another class` : `remove this class from ${them}`} first.`
  })
  const tooMany = computed(() => total.value > MOST_AT_ONCE)
  const lessText = computed(() => {
    if (!users.value.keep) return 'Delete some of them first.'
    return `${users.value.keep === 'change' ? 'Give some of them another class' : 'Remove the class from some of them'} first, or delete them.`
  })
  const confirmed = computed(() => total.value === 0 || typed.value.trim() === props.targetClass?.name)

  // The server gives no reason in production, so this names the two usual ones: something began to use the class, or
  // stopped using it, after the dialog was opened; or an issue class goes over the limit with its issues' notes and links.
  const NOT_DELETED = 'It could not be deleted. Its use may have changed, or it is too much at once. Refresh and look again.'

  const close = () => {
    if (!deleting.value) emit('close')
  }

  const remove = async () => {
    const target = props.targetClass
    if (!target || deleting.value || tooMany.value || !confirmed.value) return
    deleting.value = true
    error.value = ''
    const deleted = await modulesStore
      .deleteOrphanedClass({ classId: target.id, classKind: target.kind, cascade: total.value > 0 })
      .catch(() => false)
    deleting.value = false
    if (deleted) {
      emit('deleted')
      emit('close')
    } else {
      error.value = NOT_DELETED
    }
  }
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="560"
    :model-value="show"
    persistent
    @keydown.esc="close"
  >
    <v-card v-if="targetClass" class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner
        :close-disabled="deleting"
        :close-label="tooMany ? 'Close' : 'Cancel'"
        icon="mdi-trash-can-outline"
        :title="`Delete class: ${targetClass.name}`"
        :title-id="titleId"
        @close="close"
      />
      <div class="class-delete px-4 py-3">
        <p v-if="total === 0" class="text-body-large mb-0">Delete {{ targetClass.name }}? Nothing uses it. This cannot be undone.</p>
        <template v-else-if="tooMany">
          <p class="text-body-large mb-2">{{ targetClass.name }} cannot be deleted yet.</p>
          <p class="text-body-medium mb-0">
            {{ usersText }} use it, and at most {{ MOST_AT_ONCE.toLocaleString('en') }} can be deleted with a class.
            {{ lessText }}
          </p>
        </template>
        <template v-else>
          <p class="text-body-large mb-2">
            Delete {{ targetClass.name }} and the {{ usersText }} that {{ total === 1 ? 'uses' : 'use' }} it? This cannot be undone.
          </p>
          <p v-if="loss" class="class-delete-loss text-body-medium mb-2">
            <v-icon color="warning" icon="mdi-alert-outline" size="small" />
            {{ loss }}
          </p>
          <p v-if="keepText" class="text-body-medium mb-0">{{ keepText }}</p>
          <v-text-field
            v-model="typed"
            autofocus
            class="mt-4"
            color="secondary"
            :disabled="deleting"
            hide-details
            label="Type the class name to confirm"
            variant="outlined"
            @keydown.enter.prevent="remove"
          />
        </template>
      </div>
      <DialogFoot
        :cancel-label="tooMany ? 'Close' : 'Cancel'"
        :error="error"
        :hint="tooMany || confirmed ? '' : 'Needs the class name'"
        main-color="error"
        :main-disabled="!confirmed"
        main-icon="mdi-trash-can-outline"
        :main-label="tooMany ? '' : total === 0 ? 'Delete class' : 'Delete all'"
        :saving="deleting"
        @cancel="close"
        @main="remove"
      />
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .class-delete {
    overflow-wrap: anywhere;
  }
  .class-delete-loss {
    display: flex;
    align-items: center;
    gap: 8px;
  }
</style>
