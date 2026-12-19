// Reference-id minting. A refId is self-describing: a minted `<prefix>-<YYMMDD>-<n>` embeds its own prefix, so the
// register needs no prefix storage, no Model-node write and no counter node: the refIds are the source of truth. All
// the parsing lives in these pure helpers; the store reads the model's refIds once and runs them over the array.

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
 */
export function nextRefIdSequence(existingRefIds: string[], prefix: string, day: string): number {
  const dayPrefix = `${prefix}-${day}-`;
  let max = 0;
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

/**
 * The refId to mint, from the model's name and its risks' refIds with their creation stamps. The prefix: a validated
 * hint wins; else the prevailing prefix of the newest canonical refId, validated again so a leniently edited prefix
 * cannot propagate; else the default from the model's name.
 */
export function mintRefIdFrom(
  modelName: string,
  rows: { refId: unknown; createdAt: unknown }[],
  hintPrefix: string | null,
  iso: string,
): string {
  const ordered = rows
    .filter((x) => typeof x.refId === 'string')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((x) => x.refId as string);
  const day = yymmdd(iso);
  const derived = prevailingPrefix(ordered);
  const prefix = hintPrefix ?? (derived && isValidRefIdPrefix(derived) ? derived : null) ?? deriveDefaultPrefix(modelName);
  return `${prefix}-${day}-${nextRefIdSequence(ordered, prefix, day)}`;
}
