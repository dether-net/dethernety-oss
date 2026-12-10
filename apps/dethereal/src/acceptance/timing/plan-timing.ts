/**
 * The cold plan-build timing and the export timing, against a platform, read-only (dev-only; not shipped).
 *
 *   tsx --import <kit>/lib/fetch-alias.mjs src/acceptance/timing/plan-timing.ts \
 *       --classes <classes.json> --models <models.json> --out <file> [--runs 10] [--only plan|export]
 *
 *   classes.json  { "A3": [{ "id": <class id>, "type": component|boundary|dataflow|data }, …], "A5": [...] }
 *   models.json   { "<label>": "<platform model id>", … }   two or three sizes
 *
 * It reads through the server's own client in the HOME it runs with (the live suites' gate and context), so it never
 * handles a session itself; it refuses to start with the live write consent set, or a runtime the server would refuse.
 *
 * The plan build: per model, each class as the plan builder reads it (the class with its template and guide, the
 * guide through `withoutSecurityImpact`; and its knowledge-graph rules), cold: every run of every schedule
 * (sequential, 4 at a time) is a child process of its own, the two schedules' order alternating. The export:
 * `exportModelToSplit` and the fingerprint of what it returns, per model. Only timings, ids and counts are written,
 * through the output allow-list: never a rule, a guide, a name. Library logging is silenced and only counted, since
 * a parse error there can quote a guide or a template; messages name codes, never values.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DtClass, DtExportSplit } from '@dethernety/dt-core'
import { configProblem } from '../../config.js'
import { liveContext, livePlatform } from '../../__tests__/integration/live-platform.js'
import { foldCapability, isValidationFailure, KG_CAPABILITY, KG_CHAIN } from '../../triage/kg.js'
import { fingerprintSplitModel, MODEL_ELEMENT_ID } from '../../utils/platform-baseline.js'
import { withoutSecurityImpact } from '../../utils/guide-redaction.js'
import { checkedOutput } from './output.js'
import { budgetOf, linearFit, summary } from './stats.js'

const ID = /^[A-Za-z0-9_-]{1,128}$/
const LABEL = /^[a-z0-9_-]{1,16}$/
const TYPES = new Set(['component', 'boundary', 'dataflow', 'data'])
const MODELS = ['A3', 'A5'] as const
const SCHEDULES = ['sequential', 'concurrent'] as const
const CONCURRENCY = 4
/** The plan build's bar: under it, the plan is built inside the save; over it, a prefetch. */
export const PLAN_BAR_MS = 5_000
/** The margin the read's export budget is given over the measured p90. */
export const EXPORT_MARGIN = 0.25

type ClassRef = { id: string; type: string }
type Obj = Record<string, unknown>
type Apollo = NonNullable<Awaited<ReturnType<typeof liveContext>>['apolloClient']>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

const die = (m: string): never => {
  process.stderr.write(`plan-timing: ${m}\n`)
  process.exit(1)
}

/** Library logging off for this process, counted: a parse error there can quote a guide or a template. */
let suppressed = 0
function silenceLogging(): void {
  const count = () => {
    suppressed++
  }
  console.log = count
  console.info = count
  console.debug = count
  console.warn = count
  console.error = count
}

/** The class lists, checked: ids in the id charset, a known type each. */
export function readClasses(text: string): Record<(typeof MODELS)[number], ClassRef[]> {
  const v = JSON.parse(text) as unknown
  if (!isObj(v)) throw new Error('classes: not an object')
  const out = {} as Record<(typeof MODELS)[number], ClassRef[]>
  for (const m of MODELS) {
    const list = v[m]
    if (!Array.isArray(list) || !list.length) throw new Error(`classes: ${m} has no classes`)
    out[m] = list.map((c, i) => {
      if (!isObj(c) || typeof c.id !== 'string' || !ID.test(c.id) || typeof c.type !== 'string' || !TYPES.has(c.type)) throw new Error(`classes: ${m}[${i}]`)
      return { id: c.id, type: c.type }
    })
  }
  return out
}

/** The export models, checked: two or three, labels and ids in their charsets. */
export function readModels(text: string): Array<{ label: string; modelId: string }> {
  const v = JSON.parse(text) as unknown
  if (!isObj(v)) throw new Error('models: not an object')
  const out = Object.entries(v).map(([label, id]) => {
    if (!LABEL.test(label) || typeof id !== 'string' || !ID.test(id)) throw new Error('models: a label or an id outside its charset')
    return { label, modelId: id }
  })
  if (out.length < 2 || out.length > 3) throw new Error('models: two or three sizes')
  return out
}

/** The element count of a fingerprint: every element, the model itself not counted. */
export const elementCount = (prints: Record<string, unknown>): number => Object.keys(prints).filter((k) => k !== MODEL_ELEMENT_ID).length

const arg = (name: string) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

/** A client from the session as it stands now: built again for each phase, so a refreshed token is used. */
async function client(): Promise<Apollo> {
  const platform = await livePlatform()
  if (!platform.enabled || platform.problem) die('the live gate refused the platform (check its auth_status)')
  return (await liveContext()).apolloClient!
}

/** One class as the plan builder reads it: the class and its guide, then its rules. Counts and times only. */
async function readClass(apollo: Apollo, c: ClassRef) {
  const t0 = performance.now()
  const cls = await new DtClass(apollo).getClassById({ classId: c.id, classType: c.type })
  withoutSecurityImpact((cls as Obj | undefined)?.guide)
  const t1 = performance.now()
  let rules: number
  try {
    const r = (await apollo.query({ query: KG_CHAIN, variables: { classId: c.id }, fetchPolicy: 'network-only' })) as { data?: { kgRules?: unknown[] } }
    rules = Array.isArray(r.data?.kgRules) ? r.data!.kgRules!.length : 0
  } catch {
    rules = -1
  }
  const t2 = performance.now()
  return { class_id: c.id, class_type: c.type, class_ms: Math.round(t1 - t0), rules_ms: Math.round(t2 - t1), rules: Math.max(0, rules), class_failed: cls ? 0 : 1, failed: rules < 0 ? 1 : 0 }
}

/** One cold run of one model's plan build in one schedule (a child process), printed as one checked JSON line. */
async function oneRun(classes: ClassRef[], schedule: (typeof SCHEDULES)[number]): Promise<void> {
  const apollo = await client()
  const t0 = performance.now()
  const per: Array<Awaited<ReturnType<typeof readClass>>> = []
  if (schedule === 'sequential') for (const c of classes) per.push(await readClass(apollo, c))
  else {
    const queue = [...classes]
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) per.push(await readClass(apollo, c))
    }))
  }
  const ms = Math.round(performance.now() - t0)
  const failures = per.reduce((n, r) => n + r.class_failed + r.failed, 0)
  process.stdout.write(`${checkedOutput({ [`${schedule}_ms`]: ms, failures, per_class: schedule === 'sequential' ? per : [] }).replace(/\n\s*/g, '')}\n`)
}

/** The knowledge graph as this user gets it, as the probe tool names it. */
async function regime(apollo: Apollo): Promise<string> {
  try {
    const r = (await apollo.query({ query: KG_CAPABILITY, fetchPolicy: 'network-only' })) as { data?: { kgCapability?: unknown } }
    const probe = foldCapability(r.data?.kgCapability as never)
    if (!probe) return 'no_data'
    return probe.regime === 'kg_present' ? 'kg_present' : (probe as { reason?: string }).reason ?? 'no_data'
  } catch (err) {
    return isValidationFailure(err) ? 'module_not_loaded' : 'not_run'
  }
}

/** A child run of one model and one schedule; its line, or a stop naming only the model, schedule and exit. */
function childRun(script: string, classesFile: string, model: string, schedule: string): Obj {
  const child = spawnSync(process.execPath, [...process.execArgv, script, '--one-run', '--model', model, '--schedule', schedule, '--classes', classesFile], { env: process.env, encoding: 'utf8', timeout: 120_000 })
  if (child.status !== 0) die(`a ${model} ${schedule} run failed (exit ${child.status ?? 'none'})`)
  return JSON.parse(child.stdout.trim().split('\n').at(-1)!) as Obj
}

async function main(): Promise<void> {
  silenceLogging()
  if (process.env.DETHEREAL_TRIAGE_LIVE_WRITE) die('read-only: the live write consent (DETHEREAL_TRIAGE_LIVE_WRITE) is set')
  if (configProblem()) die('the server refuses this runtime (check its auth_status)')

  if (process.argv.includes('--one-run')) {
    const model = arg('--model') as (typeof MODELS)[number]
    const schedule = arg('--schedule') as (typeof SCHEDULES)[number]
    const classes = readClasses(readFileSync(arg('--classes') ?? die('--classes'), 'utf8'))
    if (!MODELS.includes(model) || !SCHEDULES.includes(schedule)) die('--model or --schedule')
    await oneRun(classes[model], schedule)
    return
  }

  const classesFile = arg('--classes') ?? die('--classes <file>')
  const classes = readClasses(readFileSync(classesFile, 'utf8'))
  const models = readModels(readFileSync(arg('--models') ?? die('--models <file>'), 'utf8'))
  const out = arg('--out') ?? die('--out <file>')
  const runs = Number(arg('--runs') ?? '10')
  if (!Number.isInteger(runs) || runs < 1 || runs > 50) die('--runs: 1 to 50')
  const only = arg('--only')
  if (only !== undefined && only !== 'plan' && only !== 'export') die('--only: plan or export')

  const result: Obj = { kind: 'plan-timing', version: 1, started_at: new Date().toISOString(), regime_before: await regime(await client()) }
  const write = () => writeFileSync(out, checkedOutput({ ...result, logs_suppressed: suppressed }), { mode: 0o600 })
  if (result.regime_before !== 'kg_present') {
    write()
    die(`the knowledge graph is not there for this user (${String(result.regime_before)}): the timings would not be a user's`)
  }

  if (only !== 'export') {
    const plan: Obj = {}
    const script = fileURLToPath(import.meta.url)
    let failures = 0
    for (const m of MODELS) {
      const all: Obj[] = []
      for (let i = 0; i < runs; i++) {
        // Each schedule cold in a child of its own; which goes first alternates, so neither is always the warmer.
        const order = i % 2 === 0 ? SCHEDULES : [...SCHEDULES].reverse()
        const pair: Obj = {}
        for (const s of order) {
          const line = childRun(script, classesFile, m, s)
          failures += Number(line.failures ?? 0)
          const { failures: _f, ...rest } = line
          Object.assign(pair, rest)
          pair.failures = Number(pair.failures ?? 0) + Number(line.failures ?? 0)
        }
        all.push(pair)
      }
      plan[m] = {
        classes: classes[m].length,
        sequential: summary(all.map((r) => Number(r.sequential_ms))),
        concurrent: summary(all.map((r) => Number(r.concurrent_ms))),
        runs: all,
      }
    }
    result.plan = plan
    const p90 = (m: (typeof MODELS)[number]) => (plan[m] as { concurrent: { p90_ms: number } }).concurrent.p90_ms
    const decided = MODELS.reduce((a, b) => (p90(b) > p90(a) ? b : a))
    // A read that failed is fast and wrong: any failure leaves the verdict without a valid number.
    result.verdict = { plan_p90_ms: p90(decided), under_5s: p90(decided) < PLAN_BAR_MS, decided_by: decided, failures, valid: failures === 0 }
    // Written now, so a failure in the export phase loses none of it.
    write()
  }

  if (only !== 'plan') {
    const apollo = await client()
    const sizes = []
    for (const { label, modelId } of models) {
      const times: number[] = []
      let elements = 0
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now()
        const split = await new DtExportSplit(apollo).exportModelToSplit(modelId)
        elements = elementCount(fingerprintSplitModel(split))
        times.push(Math.round(performance.now() - t0))
      }
      sizes.push({ label, model_id: modelId, elements, summary: summary(times), runs_ms: times })
    }
    const fit = linearFit(sizes.map((s) => ({ x: s.elements, y: s.summary.p90_ms })))
    result.export = { sizes, fit, budget: { ...budgetOf(fit, EXPORT_MARGIN), margin: EXPORT_MARGIN } }
  }

  result.regime_after = await regime(await client())
  write()
  const plan = result.verdict as { plan_p90_ms: number; under_5s: boolean; decided_by: string; valid: boolean; failures: number } | undefined
  if (plan) {
    process.stdout.write(plan.valid
      ? `plan build p90 ${plan.plan_p90_ms} ms (${plan.decided_by}, 4 at a time): ${plan.under_5s ? 'under' : 'over'} 5 s\n`
      : `plan build: NOT VALID, ${plan.failures} read(s) failed; run it again\n`)
  }
  const exp = result.export as { budget: { a_ms: number; per_element_ms: number } } | undefined
  if (exp) process.stdout.write(`export budget: ${exp.budget.a_ms} ms + ${exp.budget.per_element_ms} ms per element\n`)
  process.stdout.write(`written: ${out}\n`)
}

/** Whether this file is the one node was asked to run, compared as real paths (a linked folder on the way). */
const isMain = (): boolean => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  process.on('uncaughtException', (e) => die(e instanceof Error ? e.name : 'failed'))
  process.on('unhandledRejection', (e) => die(e instanceof Error ? e.name : 'failed'))
  main().catch((err: unknown) => die(err instanceof Error ? err.name : 'failed'))
}
