/**
 * The registry's check of the attribute contributions modules offer (`DTModule.getAttributeContributions`). A module's
 * answer is accepted whole or rejected whole, with the first reason found. What is accepted is exactly what the merge
 * serves: the category and properties check runs the merge itself, so the registry and the merge cannot disagree on
 * what a contribution may bind. A prefix two modules claim is rejected for both, by `uniquelyClaimed`, the rule the
 * merge leaves both out with. An answer may also carry `linkContributions`, link fields under the same prefix, which
 * `linkProblem` checks.
 */

import { isDeepStrictEqual } from 'util';
import {
  AttributeContributions,
  CONTRIBUTABLE_CLASS_TYPES,
  CONTRIBUTED_ATTRIBUTE_PREFIX,
  CONTRIBUTION_PREFIX_PATTERN,
  LINK_HOLDER_TYPES,
  LinkAttributeContribution,
  normalizeLinkText,
  uniquelyClaimed,
  withContributedFields,
  withGuideSentence,
} from '@dethernety/dt-module';
import { codePoints, FORBIDDEN_CONTRIBUTED_TEXT_CHARS, printableKeys } from '../../common/utils/display-text';
import { MAX_KEYS_PER_LINK } from '../resolver-services/link-limits';

export interface RejectedContributions {
  moduleName: string;
  /** The prefix the module claimed, when it named a string one. */
  prefix?: string;
  /** Why, naming keys and positions but never values. */
  reason: string;
}

export interface ContributionValidation {
  /** In prefix order, deeply frozen. */
  accepted: readonly AttributeContributions[];
  rejected: RejectedContributions[];
}

const CLASS_TYPES: ReadonlySet<string> = new Set(CONTRIBUTABLE_CLASS_TYPES);
const KEY_NAME = /^[a-z0-9_]{1,64}$/;

/** A key of the module's own prefix (`own` is `dtx_<prefix>_`) with a valid name, checked before any lookup. */
const isOwnKey = (key: string, own: string): boolean => key.startsWith(own) && KEY_NAME.test(key.slice(own.length));

/** Keys refused at any depth: schema references, defaults, and keywords that give a schema an identity. */
const REFUSED_KEYS = new Set([
  '$ref',
  '$dynamicRef',
  '$recursiveRef',
  'default',
  '$id',
  '$anchor',
  '$dynamicAnchor',
  '$schema',
  '$defs',
  'definitions',
]);
const REFERENCES = new Set(['$ref', '$dynamicRef', '$recursiveRef']);
const MAX_DEPTH = 32;
/** The most values (objects, lists and primitives, a shared one counted each time it is reached) an answer may hold. */
const MAX_VALUES = 10_000;
/** The most characters an answer may take: its strings and keys as walked, then its JSON text. */
const MAX_CHARACTERS = 256 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Why a value is not plain JSON data (null, booleans, strings, finite numbers, arrays, plain objects) within the
 * limits, or null. The walk stops as soon as the answer holds more than `MAX_VALUES` values or `MAX_CHARACTERS`
 * characters of strings and keys, so its cost is bounded whatever the answer's shape.
 */
function notPlainData(answer: unknown): string | null {
  const spent = { values: 0, characters: 0 };
  const walk = (value: unknown, depth: number, ancestors: unknown[]): string | null => {
    if (++spent.values > MAX_VALUES) return `more than ${MAX_VALUES} values`;
    if (value === null || typeof value === 'boolean') return null;
    if (typeof value === 'string') {
      spent.characters += value.length;
      return spent.characters > MAX_CHARACTERS ? `larger than ${MAX_CHARACTERS} characters` : null;
    }
    if (typeof value === 'number') return Number.isFinite(value) ? null : 'a number that is not finite';
    if (typeof value !== 'object') return `a ${typeof value}`;
    if (depth > MAX_DEPTH) return `nesting deeper than ${MAX_DEPTH} levels`;
    if (ancestors.includes(value)) return 'a cycle';
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return 'an object that is not plain';
    const nextAncestors = [...ancestors, value];
    const entries: [string, unknown][] = Array.isArray(value) ? value.map((item) => ['', item]) : Object.entries(value);
    for (const [key, item] of entries) {
      spent.characters += key.length;
      if (spent.characters > MAX_CHARACTERS) return `larger than ${MAX_CHARACTERS} characters`;
      const reason = walk(item, depth + 1, nextAncestors);
      if (reason !== null) return reason;
    }
    return null;
  };
  return walk(answer, 0, []);
}

/** The answer as JSON text within the size limit, or why it is not plain data within the limits. */
function plainJson(answer: unknown): { json: string } | { reason: string } {
  const reason = notPlainData(answer);
  if (reason !== null) return { reason: `not plain JSON data: ${reason}` };
  const json = JSON.stringify(answer);
  if (json.length > MAX_CHARACTERS) return { reason: `not plain JSON data: larger than ${MAX_CHARACTERS} characters` };
  return { json };
}

/**
 * The answer as the registry keeps it: a copy the module can no longer change, or why it cannot be kept. Called once
 * per answer, when the hook returns.
 */
export function snapshotAnswer(answer: unknown): { answer: unknown } | { reason: string } {
  const plain = plainJson(answer);
  return 'reason' in plain ? plain : { answer: JSON.parse(plain.json) };
}

/** The first key at any depth that names a schema reference, a default or a schema identity, or null. */
function reaching(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = reaching(item);
      if (found !== null) return found;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const [key, item] of Object.entries(value)) {
    if (REFUSED_KEYS.has(key)) return key;
    const found = reaching(item);
    if (found !== null) return found;
  }
  return null;
}

const JSON_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const COUNTS = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'];
/** Keywords whose value is one subschema. */
const SUBSCHEMA = [
  'items',
  'additionalItems',
  'additionalProperties',
  'contains',
  'propertyNames',
  'not',
  'if',
  'then',
  'else',
  'unevaluatedItems',
  'unevaluatedProperties',
];
/** Keywords whose value is a list of subschemas. */
const SUBSCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
/** Keywords whose value maps names to subschemas. */
const SUBSCHEMA_MAPS = ['properties', 'patternProperties', 'dependentSchemas'];

const compilesWithU = (pattern: string): boolean => {
  try {
    new RegExp(pattern, 'u');
    return true;
  } catch {
    return false;
  }
};

/**
 * The first schema mistake that JSONForms' own compiler (AJV through `createAjv`) refuses, at this schema or any
 * subschema, as `<keyword> at <path>`, or null. It checks the keywords below, not JSON Schema's meta-schema in full:
 * a type outside the seven, a count that is not a non-negative integer, a `required` that is not a list of strings,
 * an `enum` that is not a list, `items` that are neither a schema nor a boolean, and a pattern that does not compile
 * with the `u` flag AJV uses. Only schema positions are read, so a property named `type` is not taken for the keyword.
 */
function schemaMistake(schema: unknown, path: string): string | null {
  if (typeof schema === 'boolean') return null;
  if (!isRecord(schema)) return `a subschema at ${path}`;
  if ('type' in schema) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (types.length === 0 || !types.every((t) => typeof t === 'string' && JSON_TYPES.has(t))) return `type at ${path}`;
  }
  for (const keyword of COUNTS) {
    if (keyword in schema && !(Number.isInteger(schema[keyword]) && (schema[keyword] as number) >= 0)) return `${keyword} at ${path}`;
  }
  if ('required' in schema && !(Array.isArray(schema.required) && schema.required.every((r) => typeof r === 'string'))) {
    return `required at ${path}`;
  }
  if ('enum' in schema && !Array.isArray(schema.enum)) return `enum at ${path}`;
  if ('items' in schema && !isRecord(schema.items) && typeof schema.items !== 'boolean') return `items at ${path}`;
  if ('pattern' in schema && !(typeof schema.pattern === 'string' && compilesWithU(schema.pattern))) return `pattern at ${path}`;
  if (isRecord(schema.patternProperties)) {
    if (!Object.keys(schema.patternProperties).every(compilesWithU)) return `a patternProperties pattern at ${path}`;
  }
  for (const keyword of SUBSCHEMA) {
    if (!(keyword in schema)) continue;
    const found = schemaMistake(schema[keyword], `${path}/${keyword}`);
    if (found !== null) return found;
  }
  for (const keyword of SUBSCHEMA_LISTS) {
    const list = schema[keyword];
    if (!Array.isArray(list)) continue;
    for (const [i, item] of list.entries()) {
      const found = schemaMistake(item, `${path}/${keyword}/${i}`);
      if (found !== null) return found;
    }
  }
  for (const keyword of SUBSCHEMA_MAPS) {
    const map = schema[keyword];
    if (!isRecord(map)) continue;
    for (const [name, item] of Object.entries(map)) {
      const found = schemaMistake(item, `${path}/${keyword}/${name}`);
      if (found !== null) return found;
    }
  }
  return null;
}

/**
 * Equal as JSON data. Both sides are compared as fresh JSON copies: the merge clones with `structuredClone`, whose
 * objects can carry another realm's prototypes, and a strict comparison would count that as a difference.
 */
const sameData = (a: unknown, b: unknown): boolean =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));

/** The minimal template the merge is run on to check a contribution is served as declared. */
const minimalTemplate = () => ({ schema: { type: 'object', properties: {} }, uischema: { type: 'Categorization', elements: [] } });

/** Why one module's answer cannot be accepted on its own, or null. */
function problem(answer: unknown): string | null {
  const plain = plainJson(answer);
  if ('reason' in plain) return plain.reason;
  if (!isRecord(answer)) return 'the answer is not a record';
  const prefix = answer.prefix;
  if (typeof prefix !== 'string' || !CONTRIBUTION_PREFIX_PATTERN.test(prefix)) return 'invalid prefix';
  // A prefix names a property of the held input and a Rego reference (`input.holding.<prefix>`).
  if (prefix === 'constructor' || REGO_KEYWORDS.has(prefix)) return `prefix "${prefix}" is reserved`;
  const links = answer.linkContributions;
  if (links !== undefined && !Array.isArray(links)) return 'linkContributions must be a list';
  const hasLinks = Array.isArray(links) && links.length > 0;
  if (!Array.isArray(answer.contributions) || (answer.contributions.length === 0 && !hasLinks)) {
    return 'contributions must be a non-empty list, or an empty one beside a non-empty linkContributions';
  }
  const own = `${CONTRIBUTED_ATTRIBUTE_PREFIX}${prefix}_`;
  const keysByType = new Map<string, Set<string>>();
  let holdingCount = 0;

  for (const [i, c] of answer.contributions.entries()) {
    const at = `contribution ${i}`;
    if (!isRecord(c)) return `${at} is not a record`;
    if (!Array.isArray(c.classTypes) || c.classTypes.length === 0 || !c.classTypes.every((t) => typeof t === 'string' && CLASS_TYPES.has(t))) {
      return `${at}: invalid class types`;
    }
    if (!isRecord(c.properties) || Object.keys(c.properties).length === 0) return `${at}: properties must be a non-empty record`;
    const keys = Object.keys(c.properties);
    for (const key of keys) {
      if (!isOwnKey(key, own)) return `${at}: invalid key ${shown(key)}`;
      if (!isRecord(c.properties[key])) return `${at}: property "${key}" is not a schema record`;
      const found = reaching(c.properties[key]);
      if (found === 'default') return `${at}: property "${key}" has a default value`;
      if (found !== null && REFERENCES.has(found)) return `${at}: property "${key}" has a schema reference (${found})`;
      if (found !== null) return `${at}: property "${key}" has a schema identity keyword (${found})`;
      const mistake = schemaMistake(c.properties[key], '#');
      if (mistake !== null) return `${at}: property "${key}" has a schema the form cannot compile (${mistake})`;
    }
    for (const type of c.classTypes as string[]) {
      const seen = keysByType.get(type) ?? new Set<string>();
      const twice = keys.find((key) => seen.has(key));
      if (twice !== undefined) return `${at}: duplicate key "${twice}" for class type ${type}`;
      keys.forEach((key) => seen.add(key));
      keysByType.set(type, seen);
    }
    const category = c.category;
    if (
      !isRecord(category) ||
      category.type !== 'Category' ||
      typeof category.label !== 'string' ||
      category.label === '' ||
      !Array.isArray(category.elements) ||
      category.elements.length === 0
    ) {
      return `${at}: invalid category`;
    }
    if ('guide' in c) {
      if (!Array.isArray(c.guide)) return `${at}: the guide must be a list`;
      if (!c.guide.every((entry) => isRecord(entry) && typeof entry.option_name === 'string' && keys.includes(entry.option_name))) {
        return `${at}: a guide entry is not a record for one of its keys`;
      }
    }
    if (hasOwn(c, 'holdingFields')) {
      const reason = holdingProblem(c, keys);
      if (reason !== null) return `${at}: ${reason}`;
      holdingCount += keys.length;
    }
    // Served exactly as declared: the merge keeps only what binds inside the contribution's own keys.
    const alone = [{ prefix, contributions: [c] }] as unknown as AttributeContributions[];
    for (const type of c.classTypes as string[]) {
      const merged = withContributedFields(minimalTemplate(), type, alone) as { schema: { properties: unknown }; uischema: { elements: unknown } };
      if (!sameData(merged.schema.properties, c.properties) || !sameData(merged.uischema.elements, [category])) {
        return `${at}: the category is not served as declared (it binds outside its own keys, or holds what the form drops)`;
      }
    }
  }
  if (holdingCount > 0 && !hasLinks) return 'holdingFields needs a link contribution in the same answer';
  if (holdingCount > HOLDING_FIELDS_MAX) return `an answer may show at most ${HOLDING_FIELDS_MAX} holding fields`;
  const linkKeys = new Set<string>();
  for (const [i, c] of ((links as unknown[] | undefined) ?? []).entries()) {
    const reason = linkProblem(c, `link contribution ${i}`, own, linkKeys);
    if (reason !== null) return reason;
  }
  return null;
}

// Link contributions

const LINK_MEMBERS = new Set([
  'target',
  'label',
  'properties',
  'columns',
  'shortLabels',
  'gapHolderTypes',
  'optionalHint',
  'weakestFirst',
  'incompleteWhen',
  'showWhen',
  'suggestions',
  'guide',
  'judged',
  'noFinding',
]);
/** The value a held input gives a judged key nobody recorded: no judged key may declare it as an answer. */
const UNRECORDED_VALUE = 'unrecorded';
/** A judged key's name (the key without `dtx_<prefix>_`): a Rego identifier, so a rule reads it with a dot. */
const JUDGED_NAME = /^[a-z][a-z0-9_]*$/;
/** Rego's keywords: none can follow a dot in a reference, so none may be a judged name. */
const REGO_KEYWORDS: ReadonlySet<string> = new Set([
  'as', 'contains', 'default', 'else', 'every', 'false', 'if', 'import', 'in', 'not', 'null', 'package', 'some', 'true', 'with',
]);
const LINK_REQUIRED = ['target', 'label', 'properties', 'columns', 'shortLabels', 'gapHolderTypes', 'weakestFirst'];
const LINK_HOLDERS: ReadonlySet<string> = new Set(LINK_HOLDER_TYPES);
const INCOMPLETE_MEMBERS = new Set(['key', 'equals', 'missing', 'note']);
const SHOW_WHEN_MEMBERS = new Set(['key', 'equals']);
const SUGGESTION_MEMBERS = new Set(['codeKey', 'otherCode', 'items']);
const SUGGESTION_ITEM_MEMBERS = new Set(['text', 'code']);
const OPTION_MEMBERS = new Set(['const', 'title']);

type FieldKind = 'enum' | 'string' | 'number' | 'boolean';
/** The keywords each kind of link field may hold; nothing else reaches the form or the write. */
const FIELD_KEYWORDS: Record<FieldKind, ReadonlySet<string>> = {
  enum: new Set(['type', 'title', 'description', 'oneOf']),
  string: new Set(['type', 'title', 'description', 'maxLength']),
  number: new Set(['type', 'title', 'description', 'minimum', 'maximum']),
  boolean: new Set(['type', 'title', 'description']),
};
const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean']);

const LABEL_MAX = 48;
const SHORT_LABEL_MAX = 24;
const FIELD_TITLE_MAX = 120;
const OPTION_TITLE_MAX = 200;
const NOTE_MAX = 200;
const CONST_MAX = 64;
const STRING_MAX = 2000;
const GUIDE_TEXT_MAX = 2000;

type FieldInfo = { kind: 'enum'; consts: string[] } | { kind: 'string'; maxLength: number } | { kind: 'number' | 'boolean' };

/** A key as a reason may quote it. */
const shown = (key: string): string => printableKeys([key]);

const hasOwn = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** The first member of `record` outside `allowed`, or undefined. */
const unknownMember = (record: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined =>
  Object.keys(record).find((key) => !allowed.has(key));

/** Why `text` cannot be shown as display text of at most `max` code points, or null. */
function textProblem(text: unknown, max: number): string | null {
  if (typeof text !== 'string') return 'is not a string';
  if (text.trim() === '') return 'is empty';
  if (FORBIDDEN_CONTRIBUTED_TEXT_CHARS.test(text)) return 'holds a character that cannot be shown';
  if (codePoints(text) > max) return `is longer than ${max} code points`;
  return null;
}

/** The same set, whatever the order and with no repeats. */
const sameSet = (list: readonly string[], expected: readonly string[]): boolean =>
  list.length === expected.length && new Set(list).size === list.length && list.every((item) => expected.includes(item));

/** What a link field's schema allows, or why it is not a field the platform can show and write. */
function linkField(schema: unknown): FieldInfo | { reason: string } {
  if (!isRecord(schema)) return { reason: 'is not a schema record' };
  const type = schema.type;
  if (typeof type !== 'string' || !SCALAR_TYPES.has(type)) return { reason: 'type must be one of string, number, integer or boolean' };
  const kind: FieldKind = hasOwn(schema, 'oneOf') ? 'enum' : type === 'integer' ? 'number' : (type as FieldKind);
  if (kind === 'enum' && type !== 'string') return { reason: 'oneOf is allowed on a string only' };
  const extra = unknownMember(schema, FIELD_KEYWORDS[kind]);
  if (extra !== undefined) return { reason: `holds ${shown(extra)}, which a link field of its kind may not` };
  const title = textProblem(schema.title, FIELD_TITLE_MAX);
  if (title !== null) return { reason: `its title ${title}` };
  if (hasOwn(schema, 'description')) {
    const description = textProblem(schema.description, NOTE_MAX);
    if (description !== null) return { reason: `its description ${description}` };
  }
  if (kind === 'enum') {
    const options = schema.oneOf;
    if (!Array.isArray(options) || options.length === 0) return { reason: 'oneOf must be a non-empty list' };
    const consts: string[] = [];
    for (const [j, option] of options.entries()) {
      if (!isRecord(option) || unknownMember(option, OPTION_MEMBERS) !== undefined || !hasOwn(option, 'const') || !hasOwn(option, 'title')) {
        return { reason: `value ${j} must be exactly { const, title }` };
      }
      const value = option.const;
      if (typeof value !== 'string' || value.trim() === '' || codePoints(value) > CONST_MAX || normalizeLinkText(value) !== value) {
        return { reason: `value ${j} must be a non-blank string of at most ${CONST_MAX} code points, unchanged by normalisation` };
      }
      if (consts.includes(value)) return { reason: `value ${j} is given twice` };
      const optionTitle = textProblem(option.title, OPTION_TITLE_MAX);
      if (optionTitle !== null) return { reason: `the title of value ${j} ${optionTitle}` };
      consts.push(value);
    }
    return { kind, consts };
  }
  if (kind === 'string') {
    const maxLength = schema.maxLength;
    if (!Number.isInteger(maxLength) || (maxLength as number) < 1 || (maxLength as number) > STRING_MAX) {
      return { reason: `maxLength must be an integer from 1 to ${STRING_MAX}` };
    }
    return { kind, maxLength: maxLength as number };
  }
  if (kind === 'number') {
    for (const bound of ['minimum', 'maximum']) {
      if (hasOwn(schema, bound) && !(typeof schema[bound] === 'number' && Number.isFinite(schema[bound]))) {
        return { reason: `${bound} must be a finite number` };
      }
    }
    if (hasOwn(schema, 'minimum') && hasOwn(schema, 'maximum') && (schema.minimum as number) > (schema.maximum as number)) {
      return { reason: 'minimum is above maximum' };
    }
  }
  return { kind } as FieldInfo;
}

// Holding fields: a data contribution's own fields, shown beside the link fields in the holding views.

const HOLDING_FIELDS_MAX = 4;

/**
 * Why a data contribution cannot set `holdingFields`, or null. The views draw an enumeration as a select and a number
 * as a bounded field, so only those, with the link fields' checks on titles and option titles.
 */
function holdingProblem(c: Record<string, unknown>, keys: string[]): string | null {
  if (c.holdingFields !== true) return 'holdingFields must be true';
  if (!(c.classTypes as string[]).includes('data')) return 'holdingFields needs the data class type';
  const label = textProblem((c.category as Record<string, unknown>).label, LABEL_MAX);
  if (label !== null) return `the holding fields' category label ${label}`;
  for (const key of keys) {
    const schema = (c.properties as Record<string, unknown>)[key];
    const field = linkField(schema);
    const why =
      'reason' in field
        ? field.reason
        : field.kind === 'enum' || (field.kind === 'number' && hasOwn(schema as object, 'minimum') && hasOwn(schema as object, 'maximum'))
          ? null
          : 'it is not an enumeration or a number with both minimum and maximum';
    if (why !== null) return `property "${key}" cannot be shown in the holding views: ${why}`;
  }
  return null;
}

/** Why a link contribution's descriptor records are not of their closed shapes, or null. */
function descriptorShapeProblem(c: Record<string, unknown>): string | null {
  if (!isStringList(c.columns)) return 'columns must be a list of strings';
  if (!isStringList(c.gapHolderTypes)) return 'gapHolderTypes must be a list of strings';
  if (!isRecord(c.shortLabels) || !Object.values(c.shortLabels).every((labels) => isRecord(labels) && Object.values(labels).every((l) => typeof l === 'string'))) {
    return 'shortLabels must map keys to records of strings';
  }
  if (!isRecord(c.weakestFirst) || !Object.values(c.weakestFirst).every(isStringList)) return 'weakestFirst must map keys to lists of strings';
  if (hasOwn(c, 'optionalHint') && typeof c.optionalHint !== 'string') return 'optionalHint must be a string';
  if (hasOwn(c, 'incompleteWhen')) {
    if (!Array.isArray(c.incompleteWhen)) return 'incompleteWhen must be a list';
    for (const [j, entry] of c.incompleteWhen.entries()) {
      if (
        !isRecord(entry) ||
        unknownMember(entry, INCOMPLETE_MEMBERS) !== undefined ||
        typeof entry.key !== 'string' ||
        !isStringList(entry.equals) ||
        entry.equals.length === 0 ||
        (hasOwn(entry, 'missing') && typeof entry.missing !== 'string') ||
        typeof entry.note !== 'string'
      ) {
        return `incompleteWhen entry ${j} must be exactly { key, equals, note } with an optional missing, equals a non-empty list`;
      }
    }
  }
  if (hasOwn(c, 'showWhen')) {
    if (!isRecord(c.showWhen)) return 'showWhen must be a record';
    for (const [key, rule] of Object.entries(c.showWhen)) {
      if (!isRecord(rule) || unknownMember(rule, SHOW_WHEN_MEMBERS) !== undefined || typeof rule.key !== 'string' || !isStringList(rule.equals) || rule.equals.length === 0) {
        return `showWhen ${shown(key)} must be exactly { key, equals }, equals a non-empty list`;
      }
    }
  }
  if (hasOwn(c, 'suggestions')) {
    if (!isRecord(c.suggestions)) return 'suggestions must be a record';
    for (const [key, suggestion] of Object.entries(c.suggestions)) {
      if (
        !isRecord(suggestion) ||
        unknownMember(suggestion, SUGGESTION_MEMBERS) !== undefined ||
        typeof suggestion.codeKey !== 'string' ||
        typeof suggestion.otherCode !== 'string' ||
        !Array.isArray(suggestion.items) ||
        !suggestion.items.every(
          (item) => isRecord(item) && unknownMember(item, SUGGESTION_ITEM_MEMBERS) === undefined && typeof item.text === 'string' && typeof item.code === 'string',
        )
      ) {
        return `suggestions ${shown(key)} must be exactly { codeKey, otherCode, items }, each item exactly { text, code }`;
      }
    }
  }
  if (hasOwn(c, 'guide') && !Array.isArray(c.guide)) return 'the guide must be a list';
  if (hasOwn(c, 'judged') && !(isStringList(c.judged) && c.judged.length > 0)) return 'judged must be a non-empty list of keys';
  if (hasOwn(c, 'noFinding') && !(isRecord(c.noFinding) && Object.values(c.noFinding).every(isStringList))) {
    return 'noFinding must map keys to lists of values';
  }
  return null;
}

/** Why a guide entry holds text that cannot be shown beside the link form, or null. Every string at any depth counts. */
function guideTextProblem(value: unknown): string | null {
  if (typeof value === 'string') {
    if (FORBIDDEN_CONTRIBUTED_TEXT_CHARS.test(value)) return 'holds a character that cannot be shown';
    if (codePoints(value) > GUIDE_TEXT_MAX) return `holds a text longer than ${GUIDE_TEXT_MAX} code points`;
    return null;
  }
  const children = Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : [];
  for (const child of children) {
    const found = guideTextProblem(child);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Why one link contribution cannot be accepted, or null. `own` is the module's key prefix, and `seen` the keys its
 * earlier link contributions declared. Every record a key or a value indexes is read through its own members only.
 */
function linkProblem(c: unknown, at: string, own: string, seen: Set<string>): string | null {
  if (!isRecord(c)) return `${at} is not a record`;
  const extra = unknownMember(c, LINK_MEMBERS);
  if (extra !== undefined) return `${at}: unknown member ${shown(extra)}`;
  const absent = LINK_REQUIRED.find((member) => !hasOwn(c, member));
  if (absent !== undefined) return `${at}: ${absent} is missing`;
  if (c.target !== 'dataItemHolder') return `${at}: target must be "dataItemHolder"`;
  if (!isRecord(c.properties) || Object.keys(c.properties).length === 0) return `${at}: properties must be a non-empty record`;
  const shape = descriptorShapeProblem(c);
  if (shape !== null) return `${at}: ${shape}`;

  // Keys: the shape first, before any lookup.
  const fields = new Map<string, FieldInfo>();
  for (const key of Object.keys(c.properties)) {
    if (!isOwnKey(key, own)) return `${at}: invalid key ${shown(key)}`;
    if (seen.has(key)) return `${at}: key ${shown(key)} is declared by another link contribution of this module`;
    seen.add(key);
  }
  for (const [key, schema] of Object.entries(c.properties)) {
    const field = linkField(schema);
    if ('reason' in field) return `${at}: property ${shown(key)} ${field.reason}`;
    fields.set(key, field);
  }
  const enumValues = (key: string): string[] | undefined => {
    const field = fields.get(key);
    return field?.kind === 'enum' ? field.consts : undefined;
  };

  const label = textProblem(c.label, LABEL_MAX);
  if (label !== null) return `${at}: the label ${label}`;
  if (hasOwn(c, 'optionalHint')) {
    const hint = textProblem(c.optionalHint, NOTE_MAX);
    if (hint !== null) return `${at}: the optional hint ${hint}`;
  }

  // Columns and their short labels.
  const columns = c.columns as string[];
  const shortLabels = c.shortLabels as Record<string, Record<string, string>>;
  if (new Set(columns).size !== columns.length) return `${at}: a column is given twice`;
  for (const column of columns) {
    if (enumValues(column) === undefined) return `${at}: column ${shown(column)} is not an enum key of this contribution`;
  }
  const labelled = Object.keys(shortLabels);
  if (!sameSet(labelled, columns)) return `${at}: shortLabels must have exactly the columns' keys`;
  for (const column of columns) {
    const labels = shortLabels[column];
    const values = enumValues(column) as string[];
    if (!sameSet(Object.keys(labels), values)) return `${at}: the short labels of ${shown(column)} must cover exactly its values`;
    // The same-set check above compares own keys, so every value has a short label of its own here.
    for (const [j, value] of values.entries()) {
      const problem = textProblem(labels[value], SHORT_LABEL_MAX);
      if (problem !== null) return `${at}: the short label of ${shown(column)} value ${j} ${problem}`;
    }
  }

  // The weakest-first order of every enum key.
  const weakestFirst = c.weakestFirst as Record<string, string[]>;
  const enumKeys = [...fields].filter(([, field]) => field.kind === 'enum').map(([key]) => key);
  if (!sameSet(Object.keys(weakestFirst), enumKeys)) return `${at}: weakestFirst must have exactly the enum keys`;
  for (const key of enumKeys) {
    if (!sameSet(weakestFirst[key], enumValues(key) as string[])) return `${at}: weakestFirst of ${shown(key)} must order exactly its values`;
  }

  const gapHolderTypes = c.gapHolderTypes as string[];
  if (!gapHolderTypes.every((type) => LINK_HOLDERS.has(type)) || new Set(gapHolderTypes).size !== gapHolderTypes.length) {
    return `${at}: gapHolderTypes must be distinct holder types`;
  }

  // incompleteWhen, showWhen and suggestions name only this contribution's keys and values.
  const namesEnumValues = (key: string, equals: string[]): boolean => {
    const values = enumValues(key);
    return values !== undefined && equals.every((value) => values.includes(value));
  };
  for (const [j, entry] of ((c.incompleteWhen ?? []) as { key: string; equals: string[]; missing?: string; note: string }[]).entries()) {
    if (!namesEnumValues(entry.key, entry.equals)) return `${at}: incompleteWhen entry ${j} must name an enum key and its values`;
    // Without `missing`, the value itself is incomplete; with it, it must be another key of this contribution.
    if (entry.missing !== undefined) {
      if (!fields.has(entry.missing)) return `${at}: incompleteWhen entry ${j} names a missing key outside this contribution`;
      // A value can never be missing while that same key holds one of the values: the rule could never apply.
      if (entry.missing === entry.key) return `${at}: incompleteWhen entry ${j} names its own key as missing`;
    }
    const note = textProblem(entry.note, NOTE_MAX);
    if (note !== null) return `${at}: the note of incompleteWhen entry ${j} ${note}`;
  }
  for (const [key, rule] of Object.entries((c.showWhen ?? {}) as Record<string, { key: string; equals: string[] }>)) {
    if (!fields.has(key)) return `${at}: showWhen names ${shown(key)}, outside this contribution`;
    if (!namesEnumValues(rule.key, rule.equals)) return `${at}: showWhen ${shown(key)} must name an enum key and its values`;
    // Rules are one level deep: the key a rule names is always shown. This also refuses a key that depends on itself
    // (a hidden field could never hold the value that shows it) and every cycle.
    if (hasOwn(c.showWhen as object, rule.key)) {
      return `${at}: showWhen ${shown(key)} names ${shown(rule.key)}, which has a rule of its own: rules are one level deep`;
    }
  }

  // Judged keys reach the held rules: enum keys only, none with a value the input uses for "not recorded".
  const judged = (c.judged ?? []) as string[];
  for (const [j, key] of judged.entries()) {
    if (judged.indexOf(key) !== j) return `${at}: judged names ${shown(key)} twice`;
    const values = enumValues(key);
    if (values === undefined) return `${at}: judged ${shown(key)} is not an enum key of this contribution`;
    // A rule reads it as input.holding.<prefix>.<name>: the name must be a Rego identifier that is not a keyword.
    const name = key.slice(own.length);
    if (!JUDGED_NAME.test(name) || REGO_KEYWORDS.has(name)) {
      return `${at}: judged ${shown(key)} must have a name that starts with a letter and is not a Rego keyword`;
    }
    if (values.includes(UNRECORDED_VALUE)) return `${at}: judged ${shown(key)} has a value named "${UNRECORDED_VALUE}"`;
    // A write of the controlling key must re-evaluate, and its order must be in the declarations' hash.
    const rule = ((c.showWhen ?? {}) as Record<string, { key: string }>)[key];
    if (rule !== undefined && hasOwn(c.showWhen as object, key) && !judged.includes(rule.key)) {
      return `${at}: judged ${shown(key)} depends on ${shown(rule.key)}, which is not judged`;
    }
  }
  for (const [key, list] of Object.entries((c.noFinding ?? {}) as Record<string, string[]>)) {
    if (!judged.includes(key)) return `${at}: noFinding names ${shown(key)}, which is not judged`;
    const values = enumValues(key) as string[];
    if (list.length === 0 || new Set(list).size !== list.length || !list.every((value) => values.includes(value))) {
      return `${at}: noFinding of ${shown(key)} must be distinct values of the key`;
    }
    // Parallel links that disagree read as the weakest value: a no-finding answer must never hide a weaker one.
    const order = (c.weakestFirst as Record<string, string[]>)[key];
    if (!list.every((value) => order.indexOf(value) >= order.length - list.length)) {
      return `${at}: noFinding of ${shown(key)} must be the strongest answers in its weakestFirst`;
    }
  }
  for (const [key, suggestion] of Object.entries(
    (c.suggestions ?? {}) as Record<string, { codeKey: string; otherCode: string; items: { text: string; code: string }[] }>,
  )) {
    const target = fields.get(key);
    if (target?.kind !== 'string') return `${at}: suggestions for ${shown(key)} must target a text key of this contribution`;
    const codes = enumValues(suggestion.codeKey);
    if (codes === undefined) return `${at}: suggestions for ${shown(key)} must name an enum codeKey`;
    if (!codes.includes(suggestion.otherCode) || !suggestion.items.every((item) => codes.includes(item.code))) {
      return `${at}: suggestions for ${shown(key)} use a code outside ${shown(suggestion.codeKey)}`;
    }
    for (const [j, item] of suggestion.items.entries()) {
      const text = textProblem(item.text, target.maxLength);
      if (text !== null) return `${at}: suggestion ${j} for ${shown(key)} ${text}`;
    }
  }

  if (hasOwn(c, 'guide')) {
    for (const [j, entry] of (c.guide as unknown[]).entries()) {
      if (!isRecord(entry) || typeof entry.option_name !== 'string' || !fields.has(entry.option_name)) {
        return `${at}: guide entry ${j} is not a record for one of its keys`;
      }
      const text = guideTextProblem(entry);
      if (text !== null) return `${at}: guide entry ${j} ${text}`;
    }
  }
  return null;
}

/** One accepted link contribution as it is served: its module's prefix, and the contribution. */
export interface LinkFieldContribution {
  prefix: string;
  contribution: LinkAttributeContribution;
}

/**
 * The accepted link contributions, in prefix order, as they are served: each guide entry ends with the platform's
 * sentence, as a class guide's contributed entries do. Deeply frozen.
 */
export function linkFieldContributions(accepted: readonly AttributeContributions[]): readonly LinkFieldContribution[] {
  const served = accepted.flatMap(({ prefix, linkContributions }) =>
    (linkContributions ?? []).map((contribution) => ({
      prefix,
      contribution: Array.isArray(contribution.guide)
        ? { ...contribution, guide: contribution.guide.map((entry) => withGuideSentence(entry as Record<string, unknown>)) }
        : contribution,
    })),
  );
  return deepFreeze(JSON.parse(JSON.stringify(served)) as LinkFieldContribution[]);
}

/** One field the holding views show: its module's prefix, its key and schema, and its contribution's category label. */
export interface LinkItemField {
  prefix: string;
  key: string;
  schema: object;
  label: string;
}

/** The accepted answers' holding fields, in prefix order and each answer's declaration order. Deeply frozen. */
export function linkItemFieldContributions(accepted: readonly AttributeContributions[]): readonly LinkItemField[] {
  const served = accepted.flatMap(({ prefix, contributions }) =>
    contributions
      .filter((contribution) => contribution.holdingFields === true)
      .flatMap((contribution) =>
        Object.entries(contribution.properties).map(([key, schema]) => ({ prefix, key, schema, label: contribution.category.label })),
      ),
  );
  return deepFreeze(JSON.parse(JSON.stringify(served)) as LinkItemField[]);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * Every module's answer, checked on its own and then together: a prefix that two modules which pass on their own both
 * claim is rejected for both, whatever the order they loaded in.
 */
export function validateContributions(answers: ReadonlyMap<string, unknown>): ContributionValidation {
  const rejected: RejectedContributions[] = [];
  const passed: { moduleName: string; answer: AttributeContributions }[] = [];
  for (const [moduleName, answer] of answers) {
    const named = isRecord(answer) && typeof answer.prefix === 'string' ? { prefix: answer.prefix } : {};
    const reason = problem(answer);
    if (reason !== null) rejected.push({ moduleName, ...named, reason });
    else passed.push({ moduleName, answer: JSON.parse(JSON.stringify(answer)) });
  }
  // The merge decides which prefixes count with the same rule, so what is rejected here is what it would leave out.
  const kept = uniquelyClaimed(passed, ({ answer }) => answer.prefix);
  for (const { moduleName, answer } of passed) {
    if (!kept.some((k) => k.moduleName === moduleName && k.answer === answer)) {
      rejected.push({ moduleName, prefix: answer.prefix, reason: `prefix "${answer.prefix}" is claimed by another module too` });
    }
  }
  // A save sends one holding's keys in one entry, which takes at most MAX_KEYS_PER_LINK of them: the link keys of every
  // loaded module together stay within that, so no save or import of every field can be refused for its key count. In
  // prefix order (`kept` is sorted by prefix), so which answer is left out does not depend on the order modules load in.
  const accepted: { moduleName: string; answer: AttributeContributions }[] = [];
  let linkKeys = 0;
  for (const entry of kept) {
    const keys = (entry.answer.linkContributions ?? []).reduce((sum, link) => sum + Object.keys(link.properties).length, 0);
    if (linkKeys + keys > MAX_KEYS_PER_LINK) {
      rejected.push({
        moduleName: entry.moduleName,
        prefix: entry.answer.prefix,
        reason: `its link fields would take the loaded modules past ${MAX_KEYS_PER_LINK} link keys`,
      });
      continue;
    }
    linkKeys += keys;
    accepted.push(entry);
  }
  return { accepted: deepFreeze(accepted.map(({ answer }) => answer)), rejected };
}
