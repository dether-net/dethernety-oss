/**
 * A run's written field values against a field truth, as JSON (see field-values.ts):
 *
 *   tsx src/acceptance/score/field-values-cli.ts --truth <truth.json> --model-dir <run model folder> [--map <map.json>] [--basis <basis.json>]
 *   tsx src/acceptance/score/field-values-cli.ts --check-truth <truth.json>
 *
 * `--map` is `{ "<truth key>": "<run element id>" }`, for elements whose names do not match. `--basis` is
 * `[{ "element_id", "field", "basis" }]`: the values written with a recorded basis, reported and not graded.
 * `--classes <dir>` reads another class catalogue (default: the general module's). `--check-truth` checks a truth
 * file against the catalogue and the workflow keys, and exits 1 on a problem. A scored run exits 1 when it matched no
 * truth element or fails a limit. Reads only the paths given.
 */
import fs from 'node:fs'
import path from 'node:path'
import { checkTruth, readCatalogue, type FieldTruth, type TruthProblem } from './field-truth.js'
import { readRun, scoreFieldValues, type FieldBasis, type FieldValuesReport } from './field-values.js'

/** The general module's class catalogue, in this checkout. */
export const DEFAULT_CLASSES = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', 'modules', 'dethernety-general', 'data', 'dethernety-general')

const readJson = <T,>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T

export type FieldValuesCliResult = { check: TruthProblem[] } | { report: FieldValuesReport }

export function runFieldValuesCli(argv: string[]): FieldValuesCliResult {
  const one = (flag: string) => {
    const i = argv.indexOf(flag)
    return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : undefined
  }
  const catalogue = readCatalogue(one('--classes') ?? DEFAULT_CLASSES)
  if (!catalogue.length) throw new Error('no class catalogue: give --classes <module data folder>')
  const check = one('--check-truth')
  if (check) return { check: checkTruth(readJson<FieldTruth>(check), catalogue) }
  const truthFile = one('--truth')
  const modelDir = one('--model-dir')
  if (!truthFile || !modelDir) throw new Error('give --truth <file> and --model-dir <folder>, or --check-truth <file>')
  const truth = readJson<FieldTruth>(truthFile)
  const problems = checkTruth(truth, catalogue)
  if (problems.length) throw new Error(`the truth file has ${problems.length} problem(s); run --check-truth on it`)
  const map = one('--map')
  const basis = one('--basis')
  const { model, attributes } = readRun(modelDir)
  return {
    report: scoreFieldValues(truth, model, attributes, catalogue, {
      ...(map ? { map: readJson<Record<string, string>>(map) } : {}),
      ...(basis ? { basis: readJson<FieldBasis[]>(basis) } : {}),
    }),
  }
}

if (process.argv[1] && /field-values-cli\.[cm]?[jt]s$/.test(process.argv[1])) {
  try {
    const out = runFieldValuesCli(process.argv.slice(2))
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
    if ('check' in out && out.check.length) process.exit(1)
    // A run that matched nothing, or fails a limit, exits 1: a script that checks only the exit code sees it.
    if ('report' in out && (!out.report.pass.matchedAny || !out.report.pass.falseSecure || out.report.pass.wrongPer100 === false)) process.exit(1)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(2)
  }
}
