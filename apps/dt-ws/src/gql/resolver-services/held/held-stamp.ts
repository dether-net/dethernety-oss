import { canonicalInputHash } from '@dethernety/dt-module';
import { POLICY_STAMP_SEPARATOR } from '../shared/policy-stamp';
import { sortedIds } from './held-ids';

/**
 * Each `HANDLES` edge of an evaluated (holder, data item) pair records, per data class, what the held findings about
 * that item were last derived from: `<classId>␟<policyHash>␟<inputHash>␟<namesHash>`, the last part a hash of the
 * sorted names of the findings stored about the item. A list property, one entry per data class of the item.
 * Platform-owned: outside the link-value key pattern, so it is never read or exported as a link value, and not in the
 * GraphQL schema.
 *
 * An entry whose policy part is empty was written when the platform could not name the policy evaluated: it is never
 * current, but it keeps the input hash that disposition staleness compares against.
 */
export const HELD_STAMP_PROPERTY = 'dethernety_held_stamp';

export interface HeldStampEntry {
  classId: string;
  policyHash: string;
  inputHash: string;
  namesHash: string;
}

/** The hash of a set of finding names, whatever their order. */
export function heldNamesHash(names: Iterable<string>): string {
  return canonicalInputHash(sortedIds(new Set(names)));
}

/**
 * The evaluator part of an entry: the policy, the module version that evaluated it, the hash of the loaded judged link
 * field declarations (`-` with none), and the platform's held-evaluation revision,
 * `<policyHash>@<moduleVersion>@<judgedHash>@<revision>`. The revision stays last, where `heldEntryRevision` reads it,
 * so an instance on an older revision still sees a newer one and leaves the unit to it. Null, so the entry is never
 * current, when the policy cannot be named, or the loaded module's version is missing, differs from the one the graph
 * records (an instance on another version during a rolling deployment), or could not be stored in an entry. The judged
 * hash is hex or `-` (`judgedDeclarationsHash`).
 */
export function heldEvaluatorPart(
  policyHash: string | null,
  loadedVersion: string | null | undefined,
  graphVersion: string | null | undefined,
  judgedHash: string,
  revision: number,
): string | null {
  if (!policyHash || !loadedVersion || !graphVersion || loadedVersion !== graphVersion) return null;
  if (loadedVersion.includes(POLICY_STAMP_SEPARATOR)) return null;
  return `${policyHash}@${loadedVersion}@${judgedHash}@${revision}`;
}

/** The held-evaluation revision an entry's evaluator part names, or null when it names none (an empty or older part). */
export function heldEntryRevision(entry: HeldStampEntry): number | null {
  const parts = entry.policyHash.split('@');
  if (parts.length < 3) return null;
  const last = parts[parts.length - 1];
  return /^[0-9]+$/.test(last) ? Number(last) : null;
}

/**
 * Whether any entry for `classId` on any edge of these pairs was written by a newer held-evaluation revision than
 * `revision`: an instance still on an older platform must not overwrite what a newer one derived.
 */
export function stampedByNewerRevision(pairs: ReadonlyArray<{ edgeStamps: unknown[] }>, classId: string, revision: number): boolean {
  for (const pair of pairs) {
    for (const stamps of pair.edgeStamps) {
      const entry = edgeEntryFor(stamps, classId);
      const stamped = entry ? heldEntryRevision(entry) : null;
      if (stamped !== null && stamped > revision) return true;
    }
  }
  return false;
}

/** The entry of an evaluation of `classId` under `policyHash` (null when it cannot be named). */
export function heldStampEntry(classId: string, policyHash: string | null, inputHash: string, namesHash: string): string {
  return [classId, policyHash ?? '', inputHash, namesHash].join(POLICY_STAMP_SEPARATOR);
}

/** The prefix every entry of `classId` starts with. */
export function heldStampPrefix(classId: string): string {
  return `${classId}${POLICY_STAMP_SEPARATOR}`;
}

/** An entry read back, or null for one that does not parse. */
export function parseHeldStampEntry(entry: unknown): HeldStampEntry | null {
  if (typeof entry !== 'string') return null;
  const parts = entry.split(POLICY_STAMP_SEPARATOR);
  if (parts.length !== 4 || parts[0] === '' || parts[2] === '' || parts[3] === '') return null;
  return { classId: parts[0], policyHash: parts[1], inputHash: parts[2], namesHash: parts[3] };
}

/** The entry for `classId` on one edge, or null. */
export function edgeEntryFor(stamps: unknown, classId: string): HeldStampEntry | null {
  if (!Array.isArray(stamps)) return null;
  for (const raw of stamps) {
    const entry = parseHeldStampEntry(raw);
    if (entry && entry.classId === classId) return entry;
  }
  return null;
}

/**
 * The pair's entry for `classId`: the one every edge of the pair holds, or null when an edge holds none or the edges
 * disagree. A pair with no edge has none.
 */
export function pairEntryFor(edgeStamps: readonly unknown[], classId: string): HeldStampEntry | null {
  if (edgeStamps.length === 0) return null;
  const entries = edgeStamps.map((stamps) => edgeEntryFor(stamps, classId));
  const [first] = entries;
  if (first === null) return null;
  const same = entries.every(
    (e) => e !== null && e.policyHash === first.policyHash && e.inputHash === first.inputHash && e.namesHash === first.namesHash,
  );
  return same ? first : null;
}

/** Whether a pair's entry says its held findings follow `policyHash` (non-empty) and `inputHash`. */
export function isHeldEntryCurrent(entry: HeldStampEntry | null, policyHash: string | null, inputHash: string): boolean {
  return entry !== null && entry.policyHash !== '' && typeof policyHash === 'string' && entry.policyHash === policyHash && entry.inputHash === inputHash;
}
