import { ref, readonly, type Ref } from 'vue'
import { useAuthStore } from '@/stores/authStore'

export interface RecentModel {
  id: string
  name: string
  /** ISO time the editor last loaded the model. */
  openedAt: string
}

/** How many recently opened models are kept per user. */
export const MAX_RECENT_MODELS = 8

const storageKey = (userId: string): string => `recentModels:${userId}`

const isRecentModel = (value: unknown): value is RecentModel => {
  const v = value as RecentModel
  return !!v && typeof v.id === 'string' && v.id !== '' && typeof v.name === 'string' && typeof v.openedAt === 'string'
}

const readStorage = (key: string): RecentModel[] => {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isRecentModel).slice(0, MAX_RECENT_MODELS) : []
  } catch {
    return []
  }
}

const writeStorage = (key: string, list: RecentModel[]): void => {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // Storage full or unavailable: the list is a convenience, so losing a write is acceptable.
  }
}

/**
 * The models the signed-in user opened last in this browser, most recent first. The editor records each model it
 * loads; the home page lists them and reconciles them against the models that still exist.
 */
export function useRecentModels (): {
  recent: Readonly<Ref<RecentModel[]>>
  recordOpen: (model: { id?: string | null, name?: string | null }) => void
  reconcile: (existing: { id: string, name: string }[]) => void
} {
  const authStore = useAuthStore()
  const key = (): string => storageKey(authStore.user?.id ?? 'anonymous')
  const recent = ref<RecentModel[]>(readStorage(key()))

  function recordOpen (model: { id?: string | null, name?: string | null }): void {
    if (!model.id) return
    const k = key()
    const entry: RecentModel = { id: model.id, name: model.name ?? '', openedAt: new Date().toISOString() }
    const next = [entry, ...readStorage(k).filter(m => m.id !== model.id)].slice(0, MAX_RECENT_MODELS)
    recent.value = next
    writeStorage(k, next)
  }

  /** Drop the models that no longer exist and take each model's current name; writes back only on a change. */
  function reconcile (existing: { id: string, name: string }[]): void {
    const k = key()
    const names = new Map(existing.map(m => [m.id, m.name]))
    const stored = readStorage(k)
    const next = stored
      .filter(m => names.has(m.id))
      .map(m => (names.get(m.id) === m.name ? m : { ...m, name: names.get(m.id) ?? m.name }))
    const changed = next.length !== stored.length || next.some((m, i) => m !== stored[i])
    recent.value = next
    if (changed) writeStorage(k, next)
  }

  return { recent: readonly(recent) as Readonly<Ref<RecentModel[]>>, recordOpen, reconcile }
}
