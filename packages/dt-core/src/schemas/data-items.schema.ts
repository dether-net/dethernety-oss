/**
 * Data items schema for Dethernety threat models.
 *
 * Data items represent the types of data that flow through the system.
 * They are referenced by components and data flows to indicate what
 * data is processed or transmitted.
 *
 * Examples: "User Credentials", "Payment Information", "API Keys"
 */

import type {
  UUID,
  ClassReference,
  ControlReference,
  Identifiable,
  Attributes,
} from './common.schema.js';
import type { SecrecyPeriod } from '../dt-link-values/protection-facts.js';

/**
 * Data item representing a type of data in the system.
 *
 * Data items can be classified (e.g., "Customer PII", "Credentials")
 * and have attributes defined by their class.
 */
export interface DataItem extends Identifiable {
  /** Class assigned to this data item for categorization.
   *  Explicit `null` unassigns the class on update; absent leaves the binding untouched. */
  classData?: ClassReference | null;

  /**
   * Inline attributes for the data item.
   * In split-file format, this may be empty with attributes stored separately.
   */
  attributes?: Attributes;

  /** Author-asserted sensitivity (snake/lowercase local: 'public'|'internal'|'confidential'|'restricted'). */
  sensitivity?: string;

  /** Regulatory scopes this data falls under (free-text, e.g. "PCI cardholder", "PHI"). */
  regulatory_flags?: string[];

  /** Author-asserted origin of the content: who can write it (snake/lowercase local, one of `ORIGIN_LEVELS`). */
  origin?: string;

  /** Author-asserted: the item is a credential (password, token, key, secret, certificate). Absent ⇒ unknown. */
  is_credential?: boolean;

  /**
   * How long the content stays valuable to an attacker who records it, as a period: a platform protection fact (one of
   * `SECRECY_PERIOD_FACT`'s values). Exclusive with `secret_until`; when a file has both, the year wins. Absent ⇒ not
   * recorded; on an update, absent clears a recorded value.
   */
  secrecy_period?: SecrecyPeriod;

  /** For a single document: the last year it must stay secret, a whole number from 2000 to 2100. Absent ⇒ not recorded. */
  secret_until?: number;

  /**
   * Controls applied to this data item (SUPPORTS relationship).
   * On a push, a present list (including `[]`) replaces the item's controls, and an absent key leaves them as
   * they are on the platform. Remove a control by writing the list without it, not by deleting the key.
   */
  controls?: ControlReference[];
}

/**
 * Data items collection - the content of `data-items.json`.
 */
export interface DataItemsFile {
  /** All data items in the model */
  dataItems: DataItem[];
}

/**
 * Data item reference with additional context.
 * Used when showing where a data item is used.
 */
export interface DataItemUsage {
  /** The data item */
  dataItem: DataItem;
  /** Components that process this data */
  componentIds: UUID[];
  /** Boundaries that contain this data */
  boundaryIds: UUID[];
  /** Data flows that carry this data */
  dataFlowIds: UUID[];
}

/**
 * Build a map of data item usage across the model.
 */
export function buildDataItemUsageMap(
  dataItems: DataItem[],
  componentDataItems: Map<UUID, UUID[]>,
  boundaryDataItems: Map<UUID, UUID[]>,
  flowDataItems: Map<UUID, UUID[]>
): Map<UUID, DataItemUsage> {
  const usageMap = new Map<UUID, DataItemUsage>();

  for (const dataItem of dataItems) {
    const usage: DataItemUsage = {
      dataItem,
      componentIds: [],
      boundaryIds: [],
      dataFlowIds: [],
    };

    // Find components using this data item
    for (const [componentId, itemIds] of componentDataItems) {
      if (itemIds.includes(dataItem.id)) {
        usage.componentIds.push(componentId);
      }
    }

    // Find boundaries using this data item
    for (const [boundaryId, itemIds] of boundaryDataItems) {
      if (itemIds.includes(dataItem.id)) {
        usage.boundaryIds.push(boundaryId);
      }
    }

    // Find flows using this data item
    for (const [flowId, itemIds] of flowDataItems) {
      if (itemIds.includes(dataItem.id)) {
        usage.dataFlowIds.push(flowId);
      }
    }

    usageMap.set(dataItem.id, usage);
  }

  return usageMap;
}

/**
 * Find orphaned data items (not used by any element).
 */
export function findOrphanedDataItems(
  dataItems: DataItem[],
  usageMap: Map<UUID, DataItemUsage>
): DataItem[] {
  return dataItems.filter(item => {
    const usage = usageMap.get(item.id);
    if (!usage) return true;
    return (
      usage.componentIds.length === 0 &&
      usage.boundaryIds.length === 0 &&
      usage.dataFlowIds.length === 0
    );
  });
}

/**
 * Group data items by their class.
 */
export function groupDataItemsByClass(
  dataItems: DataItem[]
): Map<string, DataItem[]> {
  const groups = new Map<string, DataItem[]>();

  for (const item of dataItems) {
    const classKey = item.classData?.name ?? 'Unclassified';
    const existing = groups.get(classKey) ?? [];
    existing.push(item);
    groups.set(classKey, existing);
  }

  return groups;
}
