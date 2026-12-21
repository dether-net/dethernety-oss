import { aggregateLinkEdges, canonicalInputHash, hiddenLinkKeys } from '@dethernety/dt-module';
import type { HeldInput, HeldJudgedValues, LinkAttributeContribution } from '@dethernety/dt-module';
import type { LinkFieldContribution } from '../../module-management-services/attribute-contributions';

/**
 * The judged link fields of the loaded modules: the link fields a module marks `judged`, whose values a data class's
 * held rules read as `input.holding.<prefix>.<name>`. A module's other link fields never reach a rule.
 */

/** The value a judged field takes when nothing is recorded, or the stored value is not one of its answers. */
const UNRECORDED = 'unrecorded';

/** One judged field: its full key, its name in the input, its declared answers and its no-finding answers. */
export interface JudgedField {
  key: string;
  name: string;
  values: readonly string[];
  noFinding: readonly string[];
}

/** One link contribution with judged fields, and the prefix of the module that declares it. */
export interface JudgedDeclaration {
  prefix: string;
  contribution: LinkAttributeContribution;
  fields: readonly JudgedField[];
}

/**
 * The loaded contributions with judged fields, in the registry's order (by prefix). A field's answers are its
 * `weakestFirst`, which the registry holds to exactly the key's answers.
 */
export function judgedDeclarations(fields: readonly LinkFieldContribution[]): JudgedDeclaration[] {
  return fields
    .filter(({ contribution }) => Array.isArray(contribution.judged) && contribution.judged.length > 0)
    .map(({ prefix, contribution }) => ({
      prefix,
      contribution,
      fields: (contribution.judged ?? []).map((key) => ({
        key,
        name: key.slice(`dtx_${prefix}_`.length),
        values: [...(contribution.weakestFirst?.[key] ?? [])],
        noFinding: [...(contribution.noFinding?.[key] ?? [])],
      })),
    }));
}

/** The full keys of every judged field: a write of one of them changes the held input. */
export function judgedEdgeKeys(fields: readonly LinkFieldContribution[]): Set<string> {
  return new Set(fields.flatMap(({ contribution }) => contribution.judged ?? []));
}

/** The show rule of a key, with its values sorted, or null (rules are one level deep). */
function ruleOf(key: string, contribution: LinkAttributeContribution): { key: string; equals: string[] } | null {
  const rules = contribution.showWhen ?? {};
  if (!Object.prototype.hasOwnProperty.call(rules, key)) return null;
  return { key: rules[key].key, equals: [...rules[key].equals].sort() };
}

/**
 * A hash of everything about the judged fields that decides a held input or the platform's no-finding decision: for
 * each judged field, its prefix and key, its order of weakness (which lists exactly its answers), its no-finding
 * answers and its show rule. The first 16 hex characters of a sha256, or `-` when nothing is judged. A change makes
 * every held unit be evaluated again; reordering the answers' display (`oneOf`) changes nothing.
 */
export function judgedDeclarationsHash(declarations: readonly JudgedDeclaration[]): string {
  if (declarations.length === 0) return '-';
  const content = declarations.flatMap(({ prefix, contribution, fields }) =>
    fields.map((field) => ({
      prefix,
      key: field.key,
      weakestFirst: field.values,
      noFinding: [...field.noFinding].sort(),
      showWhen: ruleOf(field.key, contribution),
    })),
  );
  return canonicalInputHash(content).slice(0, 16);
}

/**
 * The judged values of one holding, by prefix and name, from its edges read weakest first by each contribution's order.
 * A field that does not count (`hiddenLinkKeys`) is null; one with no recorded value, or a value that is not one of its
 * answers, is `"unrecorded"`.
 */
export function judgedHoldingValues(
  edges: readonly Record<string, unknown>[],
  declarations: readonly JudgedDeclaration[],
): Record<string, HeldJudgedValues> {
  // No prototype: a prefix is only ever an own key.
  const out: Record<string, HeldJudgedValues> = Object.create(null);
  for (const { prefix, contribution, fields } of declarations) {
    const shown = aggregateLinkEdges(edges, [contribution]).values;
    const hidden = hiddenLinkKeys(shown, contribution);
    const values = (out[prefix] ??= {});
    for (const field of fields) {
      const value = shown[field.key];
      values[field.name] = hidden.has(field.key) ? null : typeof value === 'string' && field.values.includes(value) ? value : UNRECORDED;
    }
  }
  return out;
}

/** Whether a judged value of the holding is one of its field's no-finding answers. */
export function judgedNoFinding(holding: HeldInput['holding'], declarations: readonly JudgedDeclaration[]): boolean {
  return declarations.some(({ prefix, fields }) => {
    const values = holding[prefix];
    if (typeof values !== 'object' || values === null) return false;
    return fields.some((field) => {
      const value = values[field.name];
      return typeof value === 'string' && field.noFinding.includes(value);
    });
  });
}
