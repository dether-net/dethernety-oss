/**
 * The scope split of a shared fact: of the elements a fact of its kind can be about (its targets), the ones it clearly
 * covers and the ones likely different. A confirmation by a bare "yes" reaches only the clearly covered ones, so the
 * split is strict: a part it can't classify, an outside or managed part, a cache or a queue, a copy of a store, and a
 * part a drawn flow contradicts all go to likely different, which costs a named question, never a wrong confirmation.
 * A part the person names for a sign-in is the exception: it was said by name, so its category no longer counts.
 *
 * Pure over the model and the class data (name and category), recomputed on every turn and read; never stored.
 */
import { HOP_BUCKETS, type FactKind, type HopBucket } from '../record/schema.js'
import { PEOPLE_CATEGORIES, ancestry, flowsBetween, linked, reachedFrom, within,type FactComponent, type FactFlow, type FactModel } from './model-view.js'

/** What the split reads of a fact. */
export interface FactScope {
  kind: FactKind
  enforcing_place?: string
  user_groups?: readonly string[]
  hop_buckets?: readonly HopBucket[]
  /** sign_in: the parts the person named it for */
  elements?: readonly string[]
}

export interface SplitGroup {
  id: string
  elements: readonly string[]
}

export interface Split {
  /** The elements (components, or flows for the per-hop kinds) a fact of this kind can be about */
  targets: string[]
  clearly_covered: string[]
  likely_different: string[]
  /** The per-hop kinds' flows by bucket */
  buckets?: Record<HopBucket, string[]>
}

export type SplitRefusal = 'place_not_in_model' | 'place_wrong_kind' | 'unknown_group'

/** Words naming a cache, a queue, a broker or a stream, matched as whole words in a part's name or its class name. */
const CACHE_OR_QUEUE: readonly string[] = [
  'cache', 'caches', 'elasticache', 'redis', 'valkey', 'memcache', 'memcached', 'hazelcast', 'varnish', 'cdn', 'queue',
  'queues', 'mq', 'broker', 'brokers', 'kafka', 'msk', 'kinesis', 'sqs', 'sns', 'rabbitmq', 'activemq', 'mqtt', 'mosquitto',
  'nats', 'pulsar', 'celery', 'pubsub', 'pub sub', 'event bus', 'eventbridge', 'event hub', 'event hubs', 'event grid',
  'notification hub', 'service bus', 'stream', 'streams',
]
/** Class categories of caches, queues and brokers: a part of one is never clearly covered. */
const CACHE_OR_QUEUE_CATEGORIES: ReadonlySet<string> = new Set([
  'Messaging & Integration', 'Event Streaming', 'Pub-Sub Messaging', 'Message Queue', 'Key-Value & Cache',
])
/** Words naming a copy of stored data: where encryption at rest often stops. */
const COPY_WORDS: readonly string[] = [
  'backup', 'backups', 'export', 'exports', 'snapshot', 'snapshots', 'archive', 'archives', 'replica', 'replicas', 'dump',
  'dumps', 'copy', 'copies', 'staging', 'test',
]

/** Text as whole words: camelCase split, NFKC, lower case, anything else that is not a letter or a digit a space. */
const words = (s: string) =>
  ` ${s.normalize('NFKC').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
const namesAny = (text: string, terms: readonly string[]) => {
  const w = words(text)
  const joined = ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  return terms.some((term) => w.includes(` ${term} `) || joined.includes(` ${term} `))
}

/** Whether the text names a cache, a queue, a broker or a stream as whole words. */
export const namesCacheOrQueue = (text: string): boolean => namesAny(text, CACHE_OR_QUEUE)
/** Whether the text names a copy of stored data as whole words. */
export const namesCopy = (text: string): boolean => namesAny(text, COPY_WORDS)

/** A boundary is outside when an external entity sits directly in it: outside parties and managed services. */
const outsideBoundary = (model: FactModel, boundaryId: string): boolean =>
  (model.boundaries.get(boundaryId)?.components ?? []).some((id) => model.components.get(id)?.type === 'EXTERNAL_ENTITY')

/** Whether a component is outside: external itself, or in an outside boundary at any level below the root. */
export function isOutside(model: FactModel, c: FactComponent): boolean {
  if (c.type === 'EXTERNAL_ENTITY') return true
  return ancestry(model, c.parent).some((b) => b !== model.root && outsideBoundary(model, b))
}

/**
 * A part of the system itself: its class known by name and category, not outside, not a cache, a queue or a broker by name or by
 * class category, and not a person's device.
 */
export function isSystemPart(model: FactModel, id: string): boolean {
  const c = model.components.get(id)
  if (!c || !c.classId || isOutside(model, c)) return false
  const cls = model.classes.get(c.classId)
  // A class with no category can't be told apart from a cache, a queue or a person's device by its category.
  if (!cls?.name || !cls.category) return false
  if (CACHE_OR_QUEUE_CATEGORIES.has(cls.category) || PEOPLE_CATEGORIES.has(cls.category)) return false
  return !namesCacheOrQueue(c.name) && !namesCacheOrQueue(cls.name)
}

/** Why a part a sign-in fact names can't be one of its targets. */
export type NamedPartRefusal = 'element_outside' | 'element_store' | 'element_not_reached' | 'element_unclassed'

/**
 * Why a part a sign-in fact names can't be one of its targets, or null: it must be a process of the system, not
 * outside, that the groups' elements reach over flows, with a named class. Its category doesn't matter: the person named it
 * as a place they sign in to, a virtual desktop or a broker's console alike.
 */
function namedPartRefusal(model: FactModel, reached: ReadonlySet<string>, id: string): NamedPartRefusal | null {
  const c = model.components.get(id)
  if (!c) return 'element_not_reached'
  if (isOutside(model, c)) return 'element_outside'
  if (c.type !== 'PROCESS') return 'element_store'
  if (!reached.has(id)) return 'element_not_reached'
  return c.classId && model.classes.get(c.classId)?.name ? null : 'element_unclassed'
}

/** The elements of a sign-in fact's groups, or null when one of its groups isn't among them. */
function signInActors(fact: FactScope, groups: readonly SplitGroup[]): Set<string> | null {
  const actors = new Set<string>()
  for (const g of fact.user_groups ?? []) {
    const group = groups.find((x) => x.id === g)
    if (!group) return null
    for (const e of group.elements) actors.add(e)
  }
  return actors
}

/** The parts a sign-in fact names that can't be its targets, each with why. */
export function namedPartRefusals(model: FactModel, fact: FactScope, groups: readonly SplitGroup[]): Map<string, NamedPartRefusal> {
  const out = new Map<string, NamedPartRefusal>()
  const actors = signInActors(fact, groups)
  if (!actors || fact.elements === undefined) return out
  const reached = reachedFrom(model, actors)
  for (const id of fact.elements) {
    const why = namedPartRefusal(model, reached, id)
    if (why) out.set(id, why)
  }
  return out
}

/** Whether a flow's source counts as inside the boundary: a known part, not outside, sitting in it. */
const insideSource = (model: FactModel, sourceId: string, boundaryId: string): boolean => {
  const src = model.components.get(sourceId)
  return !!src && !isOutside(model, src) && within(model, sourceId, boundaryId)
}

/** A flow's bucket: outside when an end is outside or unknown, internal when both ends share their boundary. */
export function hopBucket(model: FactModel, f: FactFlow): HopBucket {
  const s = model.components.get(f.source)
  const t = model.components.get(f.target)
  if (!s || !t || isOutside(model, s) || isOutside(model, t)) return 'outside'
  return s.parent === t.parent ? 'internal' : 'crossing'
}

const ofType = (model: FactModel, ...types: string[]) => [...model.components.values()].filter((c) => types.includes(c.type)).map((c) => c.id)
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort()

/**
 * The split: the targets, those clearly covered, and the likely different. Likely different keeps only the uncertain
 * targets inside the fact's own scope (its hops, its place): a part the fact's words don't cover is not this fact's,
 * and the field pass asks it.
 */
function result(model: FactModel, targets: string[], covered: (id: string) => boolean, buckets?: Record<HopBucket, string[]>, inScope: (id: string) => boolean = () => true): Split {
  const t = sorted(targets)
  // A model not read exactly covers nothing: every target in scope is named.
  const clearly = model.unreadable ? [] : t.filter(covered)
  const set = new Set(clearly)
  return { targets: t, clearly_covered: clearly, likely_different: t.filter((x) => !set.has(x) && inScope(x)), ...(buckets ? { buckets } : {}) }
}

/** The split of a fact over the model, or why the fact's place or groups can't be read against it. */
export function split(model: FactModel, fact: FactScope, groups: readonly SplitGroup[] = []): Split | { refusal: SplitRefusal } {
  const place = fact.enforcing_place
  if (place !== undefined) {
    const isComponent = model.components.has(place)
    const isBoundary = model.boundaries.has(place)
    if (model.flows.has(place)) return { refusal: 'place_wrong_kind' }
    if (!isComponent && !isBoundary) return { refusal: 'place_not_in_model' }
    if (isBoundary && fact.kind !== 'reach') return { refusal: 'place_wrong_kind' }
  }
  const system = (id: string) => isSystemPart(model, id)

  switch (fact.kind) {
    case 'sign_in': {
      const actors = signInActors(fact, groups)
      if (!actors) return { refusal: 'unknown_group' }
      // The parts the person named: each a process of the system, of any category, the groups reach over any number of
      // hops. With a place, carried only where a group's element that signs in at the place reaches the part, and the
      // part talks to the place.
      if (fact.elements !== undefined) {
        const reached = reachedFrom(model, actors)
        const named = fact.elements.filter((c) => namedPartRefusal(model, reached, c) === null)
        const fromPlace = place === undefined ? null : reachedFrom(model, [...actors].filter((a) => flowsBetween(model, a, place).length > 0))
        return result(model, named, (c) => fromPlace === null || (fromPlace.has(c) && linked(model, c, place!)))
      }
      // Each part's actors, from the flows into it: once per part.
      const reaching = new Map<string, string[]>()
      for (const c of ofType(model, 'PROCESS')) {
        const by = [...new Set(flowsBetween(model, null, c).map((f) => f.source))].filter((a) => actors.has(a))
        if (by.length) reaching.set(c, by)
      }
      return result(model, [...reaching.keys()], (c) => {
        if (!system(c)) return false
        if (place === undefined) return true
        // Carried only where a group's element signs in at the place and the part itself talks to the place.
        return reaching.get(c)!.some((a) => flowsBetween(model, a, place).length > 0) && linked(model, c, place)
      })
    }
    case 'service_identity': {
      const nonExternal = (id: string) => {
        const c = model.components.get(id)
        return !!c && c.type !== 'EXTERNAL_ENTITY'
      }
      const targets = [...model.flows.values()].filter((f) => nonExternal(f.source) && nonExternal(f.target))
      const byId = new Map(targets.map((f) => [f.id, f]))
      const touchesPlace = (id: string) => place === undefined || byId.get(id)!.source === place || byId.get(id)!.target === place
      return result(model, targets.map((f) => f.id), (id) => {
        const f = byId.get(id)!
        if (!system(f.source) || !system(f.target)) return false
        return touchesPlace(id)
      }, undefined, touchesPlace)
    }
    case 'transit': {
      const all = [...model.flows.values()]
      const buckets: Record<HopBucket, string[]> = { internal: [], crossing: [], outside: [] }
      const bucketOf = new Map<string, HopBucket>()
      for (const f of all) {
        const b = hopBucket(model, f)
        bucketOf.set(f.id, b)
        buckets[b].push(f.id)
      }
      for (const b of HOP_BUCKETS) buckets[b].sort()
      const byId = new Map(all.map((f) => [f.id, f]))
      const named = new Set(fact.hop_buckets ?? [])
      // The fact's scope: its named hops, and with a place the hops into and out of it.
      const inScope = (id: string) => {
        const f = byId.get(id)!
        if (named.size && !named.has(bucketOf.get(id)!)) return false
        return place === undefined || f.target === place || f.source === place
      }
      return result(model, all.map((f) => f.id), (id) => {
        const f = byId.get(id)!
        const bucket = bucketOf.get(id)!
        // With a terminating place, only the hops into it: the hop out of it is the next one, often in clear.
        if (place !== undefined) return f.target === place && (named.size === 0 || named.has(bucket))
        // Without one, an outside hop is never clearly covered, and both ends must be the system's own.
        return bucket !== 'outside' && named.has(bucket) && system(f.source) && system(f.target)
      }, buckets, inScope)
    }
    case 'at_rest': {
      const stores = ofType(model, 'STORE')
      // A store fed by another store, or named as one, holds a copy (an export, a backup, a test copy): where encryption
      // often stops.
      const isCopy = (s: string) => {
        const c = model.components.get(s)!
        const className = c.classId ? model.classes.get(c.classId)?.name ?? '' : ''
        return namesCopy(c.name) || namesCopy(className) || flowsBetween(model, null, s).some((f) => model.components.get(f.source)?.type === 'STORE')
      }
      // With a key service, its scope is the stores that use it.
      const usesPlace = (s: string) => place === undefined || linked(model, s, place)
      return result(model, stores, (s) => system(s) && !isCopy(s) && usesPlace(s), undefined, usesPlace)
    }
    case 'logging': {
      const targets = ofType(model, 'PROCESS', 'STORE')
      // Its scope: the parts that send to its sink, or, with none named, the processes, which are what log.
      const sends = (c: string) => (place === undefined ? model.components.get(c)?.type === 'PROCESS' : flowsBetween(model, c, place).length > 0)
      return result(model, targets, (c) => model.components.get(c)?.type === 'PROCESS' && system(c) && sends(c), undefined, sends)
    }
    case 'reach': {
      const targets = ofType(model, 'PROCESS', 'STORE')
      // Without a place it has no scope: nothing covered, nothing listed.
      if (place === undefined) return result(model, targets, () => false, undefined, () => false)
      const inbound = (c: string) => flowsBetween(model, null, c)
      if (model.boundaries.has(place)) {
        const direct = new Set(model.boundaries.get(place)!.components)
        return result(model, targets, (c) => {
          if (!direct.has(c) || !system(c)) return false
          // A drawn flow from outside the boundary, or from an outside party or service, contradicts "not reachable from there".
          return inbound(c).every((f) => insideSource(model, f.source, place))
        }, undefined, (c) => direct.has(c))
      }
      const behind = (c: string) => c !== place && flowsBetween(model, place, c).length > 0
      return result(model, targets, (c) => {
        if (!behind(c) || !system(c)) return false
        const parent = model.components.get(c)!.parent
        // Every flow into it comes through the place, or from a part of its own boundary that is not outside.
        return inbound(c).every((f) => f.source === place || insideSource(model, f.source, parent))
      }, undefined, behind)
    }
    case 'mechanism': {
      if (place === undefined) return result(model, ofType(model, 'PROCESS', 'STORE'), () => false, undefined, () => false)
      const downstream = sorted(flowsBetween(model, place, null).map((f) => f.target)).filter((c) => model.components.has(c) && c !== place)
      return result(model, downstream, system)
    }
  }
}
