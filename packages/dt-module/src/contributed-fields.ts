/**
 * Contributed fields: attributes a module adds to other modules' classes ({@link DTModule.getAttributeContributions}),
 * merged into each served class template and guide. Every contributed key is `dtx_<prefix>_<name>`, and the platform
 * owns the `dtx_` prefix as it owns the reserved one: whatever a class itself declares or binds under it is replaced,
 * and each module's fields appear only under its own prefix.
 *
 * The merge is the operation-fields merge made general, with a narrower drop rule. Flow, data and control classes
 * never went through the operation merge, so a class scope that is not a plain chain is kept unless it could reach a
 * contributed key or the root.
 */

import type { AttributeContributions } from './interfaces/module-interface';
import {
  CONTRIBUTED_ATTRIBUTE_PREFIX,
  LEAVE_EMPTY_UNLESS_KNOWN,
  type UnboundElement,
  withoutUnboundElements,
  withoutUnboundOptions,
} from './operation-fields';

/** A contribution's prefix: a short lowercase identifier. The registry validates with the same rule. */
export const CONTRIBUTION_PREFIX_PATTERN = /^[a-z][a-z0-9]{1,15}$/;

/**
 * The class types a contribution may be offered on. Issue classes are not: they have no guide and no attribute panel.
 * The registry validates against this list, and the template resolver passes these types to the merge.
 */
export const CONTRIBUTABLE_CLASS_TYPES = Object.freeze(['component', 'securityBoundary', 'dataFlow', 'data', 'control'] as const);

/** One of {@link CONTRIBUTABLE_CLASS_TYPES}. */
export type ContributableClassType = (typeof CONTRIBUTABLE_CLASS_TYPES)[number];

/**
 * The items whose prefix is valid ({@link CONTRIBUTION_PREFIX_PATTERN}) and claimed by no other item, sorted by prefix.
 * A prefix two or more items claim is left out for all of them, so the outcome does not depend on their order. The
 * merge and the registry both decide which prefixes count with this one rule.
 */
export function uniquelyClaimed<T>(items: readonly T[], prefixOf: (item: T) => unknown): T[] {
  const valid = items.filter((item) => {
    const prefix = prefixOf(item);
    return typeof prefix === 'string' && CONTRIBUTION_PREFIX_PATTERN.test(prefix);
  });
  const claims = new Map<string, number>();
  for (const item of valid) {
    const prefix = prefixOf(item) as string;
    claims.set(prefix, (claims.get(prefix) ?? 0) + 1);
  }
  return valid
    .filter((item) => claims.get(prefixOf(item) as string) === 1)
    .sort((a, b) => {
      const pa = prefixOf(a) as string;
      const pb = prefixOf(b) as string;
      return pa < pb ? -1 : pa > pb ? 1 : 0;
    });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isContributedKey = (key: unknown): boolean => typeof key === 'string' && key.startsWith(CONTRIBUTED_ATTRIBUTE_PREFIX);

/** The scope a contributed element may carry: a chain of `#/properties/<key>`, whose keys hold no path syntax. */
const PLAIN_SCOPE = /^#\/properties\/[^/~.[\]"'\\]+(?:\/properties\/[^/~.[\]"'\\]+)*$/;

// ── What a class scope may reach ─────────────────────────────────────────────────────────────

const COMBINATORS = new Set(['anyOf', 'allOf', 'oneOf']);
const DIGITS = /^\d+$/;
/** A data-path segment that both of JSONForms' readers take as one key: no dot, bracket, quote or escape. */
const PLAIN_KEY = /^[^/~.[\]"'\\]+$/;

/**
 * The data path segments a scope binds, exactly as JSONForms (core 3.9) derives them in `toDataPathSegments`: a
 * JSON-pointer split and decode, then a walk that skips a combinator followed by a number, skips `then` and `else`,
 * and otherwise takes the segment after the current one. No segments for the root.
 */
export function jsonFormsDataSegments(scope: string): string[] {
  const segments = scope.split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  const data: string[] = [];
  let i = segments[0] === '#' || segments[0] === '' ? 1 : 0;
  while (i < segments.length) {
    const segment = segments[i];
    if (COMBINATORS.has(segment) && DIGITS.test(segments[i + 1] ?? '')) {
      i += 2;
    } else if (segment === 'then' || segment === 'else') {
      i += 1;
    } else {
      if (i + 1 < segments.length) data.push(segments[i + 1]);
      i += 2;
    }
  }
  return data;
}

/**
 * Whether a class scope could bind a contributed key or the root. JSONForms reads the data path two ways: its reads
 * split it on dots, its updates parse it as a lodash path (dots, brackets, quotes and escapes). So a scope could bind
 * when:
 * - (A) its data path is empty: it binds the root, where JSONForms generates a control for every property,
 *   contributed ones included;
 * - (B) every segment is a plain key, so both readers take exactly these keys, and the first starts with the prefix.
 *   Contributed keys are top-level, so a path whose first key does not start with the prefix (`sdtx_count`, or `dtx_b`
 *   nested under `a`) reaches none;
 * - (C) a segment is not a plain key, and the path's text with its backslashes removed contains the prefix: a
 *   superset of every key the lodash reader takes from it;
 * - (D) it is not a string. JSONForms reads such a scope, in a rule condition, as the element's own path.
 */
function scopeCouldBind(scope: unknown): boolean {
  if (typeof scope !== 'string') return true;
  const data = jsonFormsDataSegments(scope);
  const path = data.join('.');
  if (path === '') return true;
  if (data.every((segment) => PLAIN_KEY.test(segment))) return data[0].startsWith(CONTRIBUTED_ATTRIBUTE_PREFIX);
  return path.replace(/\\/g, '').includes(CONTRIBUTED_ATTRIBUTE_PREFIX);
}

/**
 * Whether a rule condition reads data a class may not: an AND or OR reads what its conditions read; any other
 * condition reads its scope, or the element's own path when it has none.
 */
function conditionCouldBind(condition: unknown): boolean {
  if (!isRecord(condition)) return false;
  if (condition.type === 'AND' || condition.type === 'OR') {
    return !Array.isArray(condition.conditions) || condition.conditions.some(conditionCouldBind);
  }
  if (scopeCouldBind(condition.scope)) return true;
  return Array.isArray(condition.conditions) && condition.conditions.some(conditionCouldBind);
}

/** Whether a rule reads data a class may not. A rule that is not a record reads nothing. */
const ruleCouldBind = (rule: unknown): boolean => isRecord(rule) && conditionCouldBind(rule.condition);

/**
 * The class rule: an element is dropped when its scope, or its rule's condition, could reach a contributed key or
 * the root. A Control without a scope counts as one bound to the root: JSONForms composes it to its parent's path.
 */
const classUnbound: UnboundElement = (element) =>
  (('scope' in element || element.type === 'Control') && scopeCouldBind(element.scope)) || ruleCouldBind(element.rule);

/**
 * Root schema keywords through which a class could reach a contributed property: a `$ref`, which JSONForms resolves
 * before `properties`, and keywords that constrain properties other than the ones the class names.
 */
const REACHING_KEYWORDS = [
  '$ref',
  '$dynamicRef',
  '$recursiveRef',
  'patternProperties',
  'propertyNames',
  'unevaluatedProperties',
  'dependencies',
  'dependentRequired',
  'dependentSchemas',
  'if',
  'then',
  'else',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'maxProperties',
  'minProperties',
];

const reachesProperties = (schema: Record<string, unknown>): boolean =>
  REACHING_KEYWORDS.some((keyword) => keyword in schema) ||
  ('additionalProperties' in schema && schema.additionalProperties !== true && schema.additionalProperties !== undefined);

// ── The contributions that apply ─────────────────────────────────────────────────────────────

type Applied = {
  prefix: string;
  keys: string[];
  properties: Record<string, unknown>;
  category: Record<string, unknown> | null;
  guide: unknown[];
};

/**
 * The contributions for a class type, in prefix order, then in the order the module lists them. A module whose prefix
 * is invalid or claimed twice is left out ({@link uniquelyClaimed}); a contribution that does not name the class type,
 * or names no key under its own prefix, is skipped, and a key outside its own prefix is dropped.
 */
function applicable(contributions: readonly unknown[], classType: string | undefined): Applied[] {
  if (!Array.isArray(contributions) || typeof classType !== 'string') return [];
  const modules = uniquelyClaimed(
    contributions.filter((c): c is AttributeContributions => isRecord(c)),
    (c) => c.prefix,
  );
  const applied: Applied[] = [];
  for (const module of modules) {
    if (!Array.isArray(module.contributions)) continue;
    const own = `${CONTRIBUTED_ATTRIBUTE_PREFIX}${module.prefix}_`;
    for (const contribution of module.contributions as unknown[]) {
      if (!isRecord(contribution) || !Array.isArray(contribution.classTypes) || !contribution.classTypes.includes(classType)) continue;
      if (!isRecord(contribution.properties)) continue;
      const entries = Object.entries(contribution.properties).filter(([key]) => key.startsWith(own) && key.length > own.length);
      if (entries.length === 0) continue;
      const keys = entries.map(([key]) => key);
      applied.push({
        prefix: module.prefix,
        keys,
        properties: structuredClone(Object.fromEntries(entries)),
        category: contributedCategory(contribution.category, keys),
        guide: Array.isArray(contribution.guide) ? contribution.guide : [],
      });
    }
  }
  return applied;
}

/** Whether a contributed scope binds inside the contribution: a plain chain whose first key is one of its own. */
const scopeInside = (scope: unknown, keys: readonly string[]): boolean =>
  typeof scope === 'string' && PLAIN_SCOPE.test(scope) && keys.includes(scope.split('/')[2]);

function conditionInside(condition: unknown, keys: readonly string[]): boolean {
  if (!isRecord(condition)) return false;
  if (condition.type === 'AND' || condition.type === 'OR') {
    return Array.isArray(condition.conditions) && condition.conditions.every((c) => conditionInside(c, keys));
  }
  if (!scopeInside(condition.scope, keys)) return false;
  return !('conditions' in condition) || (Array.isArray(condition.conditions) && condition.conditions.every((c) => conditionInside(c, keys)));
}

/**
 * A contributed element kept only where it binds inside the contribution: a scoped element with a scope and rule
 * inside its keys, a layout with at least one such child. Labels, empty layouts and anything not a record are
 * dropped, so that on a second merge every leaf of a contributed category binds a contributed key, and the category
 * empties and is rebuilt once.
 */
function contributedElement(element: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!isRecord(element)) return null;
  if ('rule' in element && !(isRecord(element.rule) && conditionInside(element.rule.condition, keys))) return null;
  const scoped = 'scope' in element;
  if (element.type === 'Control' && !scoped) return null;
  if (scoped && !scopeInside(element.scope, keys)) return null;
  if (!('elements' in element)) return scoped ? element : null;
  if (!Array.isArray(element.elements)) return null;
  const kept = element.elements.map((child) => contributedElement(child, keys)).filter((e) => e !== null);
  return kept.length === 0 ? null : { ...element, elements: kept };
}

function contributedCategory(category: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!isRecord(category) || typeof category.label !== 'string' || !Array.isArray(category.elements)) return null;
  const elements = category.elements.map((e) => contributedElement(e, keys)).filter((e) => e !== null);
  if (elements.length === 0) return null;
  return structuredClone({ type: 'Category', label: category.label, elements });
}

// ── Template ─────────────────────────────────────────────────────────────────────────────────

/**
 * The template with the contributed fields of its class type: each contribution's properties after the class's own,
 * and one category per contribution before the class's own categories, in prefix order. Anything the class itself
 * declares or binds under the contributed prefix (properties, `required` entries, uischema elements whose scope or
 * rule could reach a contributed key or the root, and the root's own rule when it could) is removed first. Only a
 * template with `schema.properties`, a root `Categorization` and no root schema keyword that reaches other properties
 * (a `$ref`, `patternProperties`, `allOf`, …) gets fields; any other template is only cleaned, and its own schema
 * keywords stay. When fields are added, the root's own rule and read-only option are removed, as they would reach the
 * contributed categories. Applying this twice gives an equal result; a template it leaves as it was is returned as
 * the same object.
 *
 * The result shares the input's nested objects that it does not change, and never the contributions' objects.
 */
export function withContributedFields(
  template: unknown,
  classType: string | undefined,
  contributions: readonly AttributeContributions[],
): unknown {
  if (!isRecord(template) || !isRecord(template.uischema)) return template;
  const schema = template.schema;
  const uischema = template.uischema;
  const applied = applicable(contributions, classType);

  let nextSchema = schema;
  if (isRecord(schema) && isRecord(schema.properties) && Object.keys(schema.properties).some(isContributedKey)) {
    nextSchema = { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).filter(([key]) => !isContributedKey(key))) };
  }
  if (isRecord(schema) && Array.isArray(schema.required) && schema.required.some(isContributedKey)) {
    nextSchema = { ...(nextSchema as Record<string, unknown>), required: schema.required.filter((key) => !isContributedKey(key)) };
  }

  const fits =
    isRecord(schema) &&
    isRecord(schema.properties) &&
    !reachesProperties(schema) &&
    uischema.type === 'Categorization' &&
    Array.isArray(uischema.elements);
  if (!fits) {
    // The root's rule is removed, as below, rather than taking the whole form with it.
    const ruleless = ruleCouldBind(uischema.rule) ? Object.fromEntries(Object.entries(uischema).filter(([key]) => key !== 'rule')) : uischema;
    const kept = withoutUnboundElements(ruleless, classUnbound) ?? { type: 'VerticalLayout', elements: [] };
    if (kept === uischema && nextSchema === schema) return template;
    return { ...template, ...(nextSchema === schema ? {} : { schema: nextSchema }), uischema: kept };
  }

  const classCategories = uischema.elements as unknown[];
  const ownCategories = classCategories.map((e) => withoutUnboundElements(e, classUnbound)).filter((e) => e !== null);
  const held = withoutUnboundOptions(uischema, classUnbound);
  const { scope, ...unscoped } = held;
  let root: Record<string, unknown> = 'scope' in held && scopeCouldBind(scope) ? unscoped : held;
  const added = applied.filter((a) => a.category !== null).map((a) => a.category as Record<string, unknown>);

  const without = (record: Record<string, unknown>, keys: string[]) =>
    keys.some((key) => key in record) ? Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key))) : record;
  // The root's rule governs the whole form: dropped when it could read a contributed key or the root, as a class
  // element's is, and whenever fields are added, as it would reach them.
  if (ruleCouldBind(root.rule)) root = without(root, ['rule']);
  if (applied.length > 0) {
    root = without(root, ['rule']);
    if (isRecord(root.options)) {
      const options = without(root.options, ['readonly', 'readOnly']);
      if (options !== root.options) root = { ...root, options };
    }
  }

  const categoriesChanged =
    added.length > 0 ||
    ownCategories.length !== classCategories.length ||
    ownCategories.some((e, i) => e !== classCategories[i]);
  if (!categoriesChanged && root === uischema && nextSchema === schema && applied.length === 0) return template;

  const properties = { ...((nextSchema as Record<string, unknown>).properties as Record<string, unknown>) };
  for (const a of applied) Object.assign(properties, a.properties);
  return {
    ...template,
    schema: applied.length > 0 ? { ...(nextSchema as Record<string, unknown>), properties } : nextSchema,
    uischema:
      categoriesChanged || root !== uischema
        ? { ...root, elements: categoriesChanged ? [...added, ...ownCategories] : classCategories }
        : uischema,
  };
}

// ── Guide ────────────────────────────────────────────────────────────────────────────────────

/** A guide entry, copied, whose `option_description` ends with {@link LEAVE_EMPTY_UNLESS_KNOWN}. */
export function withGuideSentence(entry: Record<string, unknown>): Record<string, unknown> {
  const description = entry.option_description;
  const text =
    typeof description !== 'string' || description.trim() === ''
      ? LEAVE_EMPTY_UNLESS_KNOWN
      : description.endsWith(LEAVE_EMPTY_UNLESS_KNOWN)
        ? description
        : `${description} ${LEAVE_EMPTY_UNLESS_KNOWN}`;
  return { ...structuredClone(entry), option_description: text };
}

/**
 * The guide with each contribution's entries for its own keys appended, in prefix order, in place of any entry the
 * guide itself has for a contributed key. Every appended entry ends with {@link LEAVE_EMPTY_UNLESS_KNOWN}. A guide
 * that is not an array is returned as it came, and one this leaves as it was as the same object.
 */
export function withContributedGuide(
  guide: unknown,
  classType: string | undefined,
  contributions: readonly AttributeContributions[],
): unknown {
  if (!Array.isArray(guide)) return guide;
  const own = guide.filter((entry) => !(isRecord(entry) && isContributedKey(entry.option_name)));
  const added = applicable(contributions, classType).flatMap((a) =>
    a.guide.filter((entry): entry is Record<string, unknown> => isRecord(entry) && a.keys.includes(entry.option_name as string)).map(withGuideSentence),
  );
  if (own.length === guide.length && added.length === 0) return guide;
  return [...own, ...added];
}

/**
 * Served template or guide text with the contributed fields of its class type. Text that does not parse, or that
 * the merge leaves as it was, is returned with its exact bytes.
 */
export function withContributedContent(
  kind: 'template' | 'guide',
  content: string,
  classType: string | undefined,
  contributions: readonly AttributeContributions[],
): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return content;
  }
  const merged =
    kind === 'template' ? withContributedFields(parsed, classType, contributions) : withContributedGuide(parsed, classType, contributions);
  return merged === parsed ? content : JSON.stringify(merged);
}
