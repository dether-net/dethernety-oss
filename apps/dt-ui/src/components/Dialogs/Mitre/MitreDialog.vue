<script setup lang="ts">
  // One entry of the MITRE data, from ATT&CK, D3FEND or ATLAS, with its description, the entries it is related to, and
  // a link to its page at MITRE. A related entry opens in the same dialog; Back returns.
  import { computed, nextTick, ref, useId } from 'vue'
  import { useAnalysisStore } from '@/stores/analysisStore'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import MitreDescription from '@/components/Mitre/MitreDescription.vue'
  import { mitreEntryOf, type MitreEntry, type MitreEntryKind, type MitreRef } from '@/utils/mitreEntry'
  import { defendUrl, mitreUrl } from '@/utils/mitreUrl'

  const props = defineProps<{ kind: MitreEntryKind, mitreId: string }>()
  const emit = defineEmits<{ close: [] }>()

  const analysisStore = useAnalysisStore()
  const titleId = `mitre-title-${useId()}`
  const ICONS: Record<MitreEntryKind, string> = {
    technique: 'mdi-fencing',
    mitigation: 'mdi-shield-star-outline',
    defend: 'mdi-shield-sun-outline',
    'atlas-technique': 'mdi-robot-outline',
    'atlas-mitigation': 'mdi-shield-star-outline',
  }

  // THE ENTRY SHOWN, and those gone through to it. The host mounts the dialog anew for each entry it opens.
  const shown = ref<MitreRef>({ kind: props.kind, id: props.mitreId, name: '' })
  const before = ref<MitreRef[]>([])
  const entry = ref<MitreEntry | null>(null)
  const state = ref<'loading' | 'ready' | 'failed'>('loading')

  const read = ({ kind, id }: MitreRef): Promise<MitreEntry | null> => {
    if (kind === 'technique') return analysisStore.getMitreAttackTechnique({ attackId: id }).then(t => t && mitreEntryOf.technique(t))
    if (kind === 'mitigation') return analysisStore.getMitreAttackMitigation({ attackId: id }).then(m => m && mitreEntryOf.mitigation(m))
    if (kind === 'defend') return analysisStore.getMitreDefendTechnique({ d3fendId: id }).then(t => t && mitreEntryOf.defend(t))
    if (kind === 'atlas-technique') return analysisStore.getMitreAtlasTechnique({ atlasId: id }).then(t => t && mitreEntryOf.atlasTechnique(t))
    return analysisStore.getMitreAtlasMitigation({ atlasId: id }).then(m => m && mitreEntryOf.atlasMitigation(m))
  }
  // Only the latest read counts: a slower one of an entry left meanwhile changes nothing.
  let reads = 0
  const load = async () => {
    const request = ++reads
    entry.value = null
    state.value = 'loading'
    const found = await read(shown.value).catch(() => null)
    if (request !== reads) return
    entry.value = found
    state.value = found ? 'ready' : 'failed'
  }
  void load()

  // The link or the button that was followed goes with the entry it was on: focus goes to the new entry.
  const body = ref<HTMLElement | null>(null)
  const show = async (next: MitreRef) => {
    shown.value = next
    void load()
    await nextTick()
    body.value?.focus()
  }
  const follow = (to: MitreRef) => {
    before.value.push({ ...shown.value, name: entry.value?.name ?? shown.value.name })
    void show(to)
  }
  const back = () => {
    const last = before.value.pop()
    if (last) void show(last)
  }

  const name = computed(() => entry.value?.name || shown.value.name)
  /** Its page: named after the entry in D3FEND, so known only once it is read. */
  const page = computed(() => (shown.value.kind === 'defend' ? defendUrl(entry.value?.uri) : mitreUrl(shown.value.id)))
  const site = computed(() => (page.value ? new URL(page.value).hostname : ''))
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="1000"
    :model-value="true"
    @update:model-value="open => { if (!open) emit('close') }"
  >
    <v-card class="d-flex flex-column overflow-hidden pa-0 ma-0 rounded-lg">
      <DialogBanner :icon="ICONS[shown.kind]" :title="`${shown.id} ${name}`.trim()" :title-id="titleId" @close="emit('close')" />
      <div ref="body" :aria-busy="state === 'loading'" :aria-labelledby="titleId" class="mitre-body" role="region" tabindex="-1">
        <p class="mitre-facts text-body-medium text-medium-emphasis">{{ entry?.facts.join(' · ') }}</p>
        <!-- Keyed: another entry starts at its top. -->
        <section :key="`${shown.kind}:${shown.id}`" class="md-section mitre-section">
          <!-- Each pane takes focus, so it can be scrolled with the keyboard. -->
          <div class="mitre-main md-main text-body-medium" tabindex="0">
            <h3 class="md-heading">Description</h3>
            <p v-if="state === 'loading'" class="mitre-loading md-faint">Loading…</p>
            <p v-else-if="state === 'failed'" class="mitre-failed" role="alert">
              <span class="text-error">Could not read {{ shown.id }} from the platform's MITRE data.</span>
              <v-btn class="ml-2" color="secondary" size="small" variant="text" @click="show(shown)">Try again</v-btn>
            </p>
            <MitreDescription :text="entry?.description" />
            <p v-if="entry && !entry.description" class="md-faint">No description is recorded.</p>
          </div>
          <aside aria-label="Related entries" class="mitre-related md-aside" tabindex="0">
            <div v-for="group in entry?.related ?? []" :key="group.title">
              <h3 class="md-heading">{{ group.title }}</h3>
              <ul>
                <li v-for="to in group.entries" :key="to.id">
                  <button class="name-link" type="button" @click="follow(to)">{{ to.id }} {{ to.name }}</button>
                </li>
              </ul>
            </div>
            <p v-if="entry && entry.related.length === 0" class="md-faint">No related entries are recorded.</p>
          </aside>
        </section>
      </div>
      <DialogFoot cancel-label="" class="mitre-foot" main-label="">
        <template v-if="before.length > 0" #start>
          <v-btn
            class="mitre-back"
            color="secondary"
            prepend-icon="mdi-arrow-left"
            variant="text"
            @click="back"
          >Back to {{ before[before.length - 1].id }}</v-btn>
        </template>
        <template #end>
          <v-btn
            v-if="page"
            :aria-label="`Open ${shown.id} on ${site}, in a new tab`"
            class="mitre-page"
            color="secondary"
            :href="page"
            prepend-icon="mdi-open-in-new"
            rel="noopener noreferrer"
            target="_blank"
            variant="outlined"
          >Open on {{ site }}</v-btn>
        </template>
      </DialogFoot>
    </v-card>
  </v-dialog>
</template>

<!-- The two panes, as the details in the attributes dialog, and a name as a link. -->
<style scoped src="../../DataFlow/masterDetail.css"></style>
<style scoped src="../../DataFlow/SettingsTabs/nameLink.css"></style>

<style scoped>
  .mitre-body {
    display: flex;
    flex-direction: column;
    /* One height for every entry, so the dialog does not jump from one to the next. */
    height: min(480px, 65vh);
    padding: 12px 16px 16px;
    outline: none;
  }
  .mitre-facts {
    flex: none;
    min-height: 1.5em;
    margin: 0 0 12px;
  }
  .mitre-section {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  }
  /* Its heading level with the one beside it. */
  .mitre-main {
    padding-top: 10px;
  }
  .mitre-main p {
    margin: 0 0 12px;
  }
  .mitre-main:focus-visible,
  .mitre-related:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .mitre-related > div + div {
    margin-top: 20px;
  }
  .mitre-related ul {
    padding: 0;
    list-style: none;
  }
  .mitre-related li + li {
    margin-top: 6px;
  }
  .mitre-foot {
    min-height: 49px;
  }
</style>
