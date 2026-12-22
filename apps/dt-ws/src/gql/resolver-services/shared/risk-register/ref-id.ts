// Reference-id minting. A minted `<prefix>-<YYMMDD>-<n>` carries its own prefix, so no prefix is stored. The model
// keeps one piece of mint state: its high-water marks (`riskRefIdMarks`, the last refId minted for each prefix and
// day). The mint counts them with the live refIds, so a refId is never minted twice for a model, even after its risk
// is deleted or its refId is edited away, and writes them back with the new risk, behind the same model lock. All the
// parsing lives in these pure helpers; the store reads the model's refIds and marks once and runs them over the arrays.

import { isValidRefIdPrefix } from './input';

/**
 * A canonical, machine-minted refId. Operator-edited handles may be any shape and simply fail this match; the
 * prefix and sequence readers skip them. The greedy `(.+)` captures a multi-segment prefix (`DT-CS` in
 * `DT-CS-260717-2`); the trailing groups are the YYMMDD day and the sequence.
 */
export const CANONICAL_REFID = /^(.+)-(\d{6})-(\d+)$/;

/**
 * The register's prevailing prefix: the prefix of the most recent canonical refId. `orderedRefIds` is the model's
 * refIds ordered most-recent-first, so the first canonical match is the newest. null when no canonical refId exists
 * (an empty register, or one holding only edited handles); the caller then derives a default.
 */
export function prevailingPrefix(orderedRefIds: string[]): string | null {
  for (const rid of orderedRefIds) {
    const m = CANONICAL_REFID.exec(rid);
    if (m) return m[1];
  }
  return null;
}

/**
 * The next sequence for `<prefix>-<day>-<n>`: max(n)+1 over the model's same-prefix, same-day canonical siblings,
 * seeded at 0 so an empty set returns 1.
 *
 * Two parse guards, both load-bearing against edited refIds:
 *  - the remainder after `${prefix}-${day}-` must be a pure integer, else `X-260717-` would over-collect a sibling
 *    minted under a longer prefix `X-260717` (whose refId is `X-260717-<day2>-<m>`);
 *  - a parsed n wider than 6 digits is ignored, so an edited `…-9999999` cannot poison every later mint.
 *
 * A row the width guard skips is invisible to `max`, so max+1 could name a handle that already exists; the final
 * bump walks past occupied candidates so a mint never re-issues a live handle.
 *
 * `issued` is the highest sequence the model has already minted for this prefix and day (its high-water mark). It is
 * not width-guarded: only the mint writes it, so it is never an edited value, and the next sequence is always above it.
 */
export function nextRefIdSequence(existingRefIds: string[], prefix: string, day: string, issued = 0): number {
  const dayPrefix = `${prefix}-${day}-`;
  let max = issued;
  for (const rid of existingRefIds) {
    if (!rid.startsWith(dayPrefix)) continue;
    const rest = rid.slice(dayPrefix.length);
    if (!/^\d+$/.test(rest) || rest.length > 6) continue;
    const n = Number(rest);
    if (n > max) max = n;
  }
  const taken = new Set(existingRefIds);
  let next = max + 1;
  while (taken.has(`${dayPrefix}${next}`)) next++;
  return next;
}

/**
 * The last-resort default prefix: `DT-` + up to eight alphanumeric initials of the model name's words, uppercased (a
 * single word contributes the word itself). Degenerate names fall back to a bare `DT`. The output is always a valid
 * prefix, since it is not validated again where it is used. Reached only when no hint was sent and the register
 * holds no canonical refId.
 */
export function deriveDefaultPrefix(modelName: string): string {
  const words = String(modelName ?? '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let token = words.map((w) => w[0]).join('');
  if (token.length < 2 && words[0]) token = words[0];
  token = token.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
  return token ? `DT-${token}` : 'DT';
}

/** The YYMMDD day of a server ISO timestamp (UTC), the same instant stamped into `createdAt`. */
export const yymmdd = (iso: string): string => `${iso.slice(2, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;

/** The `<prefix>-<day>-` a canonical refId was minted under, or null for any other value. */
const markKey = (refId: string): string | null => {
  const m = CANONICAL_REFID.exec(refId);
  return m ? `${m[1]}-${m[2]}-` : null;
};

/** The YYMMDD day before a YYMMDD day, in UTC. */
const dayBefore = (day: string): string =>
  yymmdd(new Date(Date.UTC(2000 + Number(day.slice(0, 2)), Number(day.slice(2, 4)) - 1, Number(day.slice(4, 6)) - 1)).toISOString());

/**
 * The model's stored high-water marks of day `since` or later. A stored value that is not a list, and an entry that
 * is not a canonical refId, are dropped.
 */
export function currentMarks(marks: unknown, since: string): string[] {
  if (!Array.isArray(marks)) return [];
  return marks.filter((x): x is string => typeof x === 'string' && (CANONICAL_REFID.exec(x)?.[2] ?? '') >= since);
}

/**
 * The highest sequence the marks record for `prefix` on `day`, or 0. Read without the width guard: a mark is only
 * ever written by the mint.
 */
export function markedSequence(marks: unknown, prefix: string, day: string): number {
  const key = `${prefix}-${day}-`;
  let issued = 0;
  for (const mark of currentMarks(marks, day)) {
    if (markKey(mark) !== key) continue;
    const n = Number(mark.slice(key.length));
    if (n > issued) issued = n;
  }
  return issued;
}

/**
 * The marks to store after minting `refId`: the marks of its day and the day before it, or later, less the one it
 * supersedes (the same prefix and day), plus `refId`. A mint only uses its server's current day, so an older mark can
 * never be reached again; the day before is kept so a server whose clock is still before midnight, or steps back
 * across it, cannot re-issue that day's refIds, and a later day's mark is kept for the same reason. So the list holds
 * at most one mark per prefix and day, over about two days. A minted refId is always canonical, since its prefix is
 * validated or derived; for any other value the marks are kept as they are.
 */
export function marksAfterMint(marks: unknown, refId: string): string[] {
  const key = markKey(refId);
  const day = CANONICAL_REFID.exec(refId)?.[2];
  if (key === null || day === undefined) return currentMarks(marks, '');
  return [...currentMarks(marks, dayBefore(day)).filter((x) => markKey(x) !== key), refId];
}

/**
 * The refId to mint, from the model's name, its risks' refIds with their creation stamps, and its stored high-water
 * marks. The prefix: a validated hint wins; else the prevailing prefix of the newest canonical refId, validated again
 * so a leniently edited prefix cannot propagate; else the default from the model's name. The sequence starts above
 * the day's mark for the prefix, so a handle once minted stays retired after its risk is deleted or its refId is
 * edited away.
 */
export function mintRefIdFrom(
  modelName: string,
  rows: { refId: unknown; createdAt: unknown }[],
  hintPrefix: string | null,
  iso: string,
  marks: unknown,
): string {
  const ordered = rows
    .filter((x) => typeof x.refId === 'string')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((x) => x.refId as string);
  const day = yymmdd(iso);
  const derived = prevailingPrefix(ordered);
  const prefix = hintPrefix ?? (derived && isValidRefIdPrefix(derived) ? derived : null) ?? deriveDefaultPrefix(modelName);
  return `${prefix}-${day}-${nextRefIdSequence(ordered, prefix, day, markedSequence(marks, prefix, day))}`;
}
