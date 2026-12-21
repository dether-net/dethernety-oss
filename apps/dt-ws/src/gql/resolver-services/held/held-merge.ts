import type { Exposure } from '@dethernety/dt-module';
import { compareIds } from './held-ids';

/** One held item's findings, as its data class's held-data rules returned them. */
export interface HeldItemResult {
  itemId: string;
  exposures: readonly Exposure[];
}

/** One finding of a (holder, data class): its definition and the items it is about. */
export interface MergedHeldFinding {
  exposure: Exposure;
  aboutDataIds: string[];
}


const scoreOf = (exposure: Exposure): number =>
  typeof exposure.score === 'number' && Number.isFinite(exposure.score) ? exposure.score : Number.NEGATIVE_INFINITY;

const refKey = (ref: unknown): string => {
  if (typeof ref === 'string') return JSON.stringify(['', '', ref]);
  const r = (ref ?? {}) as { label?: unknown; property?: unknown; value?: unknown };
  return JSON.stringify([r.label ?? '', r.property ?? '', r.value ?? '']);
};

const justified = (ref: unknown): boolean => {
  if (!ref || typeof ref !== 'object') return false;
  const value = (ref as { attributes?: { justification?: unknown } }).attributes?.justification;
  return (typeof value === 'string' && value.length > 0) || typeof value === 'number' || typeof value === 'boolean';
};

/**
 * One finding per name across a (holder, data class)'s items. The definition is the output with the highest score (a
 * missing score ranks below any number; ties go to the smallest item id); the techniques are the union, one per
 * (label, property, value), a justified one winning over a bare one; the items are those that returned the name,
 * sorted. A finding without a usable name is left out. The result is sorted by name and does not depend on the order of `results`.
 */
export function mergeHeldResults(results: readonly HeldItemResult[]): MergedHeldFinding[] {
  const ordered = [...results].sort((a, b) => compareIds(a.itemId, b.itemId));
  const byName = new Map<string, { best: Exposure; bestItem: string; refs: Map<string, unknown>; items: Set<string> }>();
  for (const { itemId, exposures } of ordered) {
    for (const exposure of exposures) {
      const name = exposure?.name;
      if (typeof name !== 'string' || name.length === 0) continue;
      let group = byName.get(name);
      if (group === undefined) {
        group = { best: exposure, bestItem: itemId, refs: new Map(), items: new Set() };
        byName.set(name, group);
      } else if (scoreOf(exposure) > scoreOf(group.best)) {
        // Items arrive in ascending id order, so a tie keeps the smaller id's definition.
        group.best = exposure;
        group.bestItem = itemId;
      }
      group.items.add(itemId);
      for (const ref of (exposure.exploitedBy ?? []) as unknown[]) {
        const key = refKey(ref);
        const seen = group.refs.get(key);
        if (seen === undefined || (!justified(seen) && justified(ref))) group.refs.set(key, ref);
      }
    }
  }
  return [...byName.entries()]
    .sort(([a], [b]) => compareIds(a, b))
    .map(([, { best, refs, items }]) => {
      const exploitedBy = [...refs.values()] as Exposure['exploitedBy'];
      return {
        exposure: { ...best, exploitedBy },
        aboutDataIds: [...items].sort(compareIds),
      };
    });
}
