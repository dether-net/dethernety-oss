import {
  CONTRIBUTABLE_CLASS_TYPES,
  withContributedContent,
  withContributedFields,
  withGuideSentence,
} from '@dethernety/dt-module';
import { linkItemFieldContributions, linkFieldContributions, snapshotAnswer, validateContributions } from '../attribute-contributions';

/**
 * The registry's validation of attribute contributions: a module's answer is accepted whole or rejected whole, with a
 * reason, and what it accepts is exactly what the merge serves.
 */

function valid(prefix = 'example'): any {
  const kex = `dtx_${prefix}_kex`;
  const owner = `dtx_${prefix}_owner`;
  return {
    prefix,
    contributions: [
      {
        classTypes: ['dataFlow', 'data'],
        properties: {
          [kex]: { type: 'string', title: 'Key exchange', oneOf: [{ const: 'a', title: 'A' }] },
          [owner]: { type: 'string', title: 'Owner' },
        },
        category: {
          type: 'Category',
          label: 'Example',
          elements: [
            {
              type: 'VerticalLayout',
              elements: [
                { type: 'Control', scope: `#/properties/${kex}` },
                { type: 'Control', scope: `#/properties/${owner}`, rule: { effect: 'HIDE', condition: { scope: `#/properties/${kex}`, schema: { const: 'a' } } } },
              ],
            },
          ],
        },
        guide: [{ option_name: kex, option_description: 'Which key exchange.', how_to_obtain: [] }],
      },
    ],
  };
}

const run = (...entries: [string, unknown][]) => validateContributions(new Map(entries));

/** The minimal template the registry checks the merge against. */
const minimal = () => ({ schema: { type: 'object', properties: {} }, uischema: { type: 'Categorization', elements: [] } });

function isDeepFrozen(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true;
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen);
}

describe('validateContributions', () => {
  describe('accepts', () => {
    it('a valid answer, as an equal, deeply frozen copy the module can no longer change', () => {
      const answer = valid();
      const out = run(['mod-a', answer]);
      expect(out.rejected).toEqual([]);
      expect(out.accepted).toEqual([valid()]);
      expect(out.accepted[0]).not.toBe(answer);
      expect(isDeepFrozen(out.accepted)).toBe(true);
      answer.contributions[0].properties.dtx_example_kex.title = 'changed';
      expect(out.accepted).toEqual([valid()]);
    });

    it('several modules, in prefix order', () => {
      const out = run(['mod-a', valid('other')], ['mod-b', valid('example')], ['mod-c', valid('abc')]);
      expect(out.accepted.map((c) => c.prefix)).toEqual(['abc', 'example', 'other']);
    });

    it('the same key in two contributions whose class types do not meet', () => {
      const answer = valid();
      answer.contributions.push({ ...valid().contributions[0], classTypes: ['control'] });
      expect(run(['mod-a', answer]).accepted).toHaveLength(1);
    });

    it('a module without contributions to offer: nothing to validate', () => {
      expect(run()).toEqual({ accepted: [], rejected: [] });
    });

    it.each([...CONTRIBUTABLE_CLASS_TYPES])('each class type dt-module lists as contributable: %s', (classType) => {
      const answer = valid();
      answer.contributions[0].classTypes = [classType];
      expect(run(['mod-a', answer]).accepted).toHaveLength(1);
    });
  });

  const nested = (depth: number) => {
    let value: any = { type: 'string' };
    for (let i = 0; i < depth; i++) value = { type: 'object', properties: { a: value } };
    return value;
  };
  const cycle = () => {
    const o: any = { type: 'object' };
    o.properties = { self: o };
    return o;
  };

  // Each case changes a valid answer in one way; the reason names what is wrong.
  const rejected: [string, (a: any) => void, RegExp][] = [
    ['a function', (a) => (a.contributions[0].properties.dtx_example_kex.format = () => 'x'), /plain JSON/],
    ['a class instance', (a) => (a.contributions[0].properties.dtx_example_kex.x = new (class Box {})()), /plain JSON/],
    ['a Date', (a) => (a.contributions[0].properties.dtx_example_kex.x = new Date(0)), /plain JSON/],
    ['NaN', (a) => (a.contributions[0].properties.dtx_example_kex.maxLength = NaN), /plain JSON/],
    ['an undefined value', (a) => (a.contributions[0].properties.dtx_example_kex.x = undefined), /plain JSON/],
    ['a symbol', (a) => (a.contributions[0].properties.dtx_example_kex.x = Symbol('s')), /plain JSON/],
    ['a cycle', (a) => (a.contributions[0].properties.dtx_example_kex = cycle()), /plain JSON/],
    ['nesting past 32 levels', (a) => (a.contributions[0].properties.dtx_example_kex = nested(40)), /plain JSON/],
    ['an invalid prefix', (a) => (a.prefix = 'Example'), /prefix/],
    // A prefix names an object property and a Rego reference: the Object prototype's and Rego's keywords are refused.
    ['the prefix constructor', (a) => (a.prefix = 'constructor'), /prefix "constructor" is reserved/],
    ['a Rego keyword as the prefix', (a) => (a.prefix = 'contains'), /prefix "contains" is reserved/],
    ['a missing prefix', (a) => delete a.prefix, /prefix/],
    ['no contributions', (a) => (a.contributions = []), /contributions/],
    ['contributions that are not a list', (a) => (a.contributions = { x: 1 }), /contributions/],
    ['a contribution that is not a record', (a) => a.contributions.push('x'), /contribution/],
    ['the issue class type', (a) => (a.contributions[0].classTypes = ['issue']), /class type/],
    ['an unknown class type', (a) => (a.contributions[0].classTypes = ['dataflow']), /class type/],
    ['no class type', (a) => (a.contributions[0].classTypes = []), /class type/],
    ['a key outside the prefix', (a) => (a.contributions[0].properties.dtx_other_a = { type: 'string' }), /key/],
    ['a key with a dot', (a) => (a.contributions[0].properties['dtx_example_x.y'] = { type: 'string' }), /key/],
    ['a key with a bracket', (a) => (a.contributions[0].properties['dtx_example_x[0]'] = { type: 'string' }), /key/],
    ['a key in capitals', (a) => (a.contributions[0].properties.dtx_example_X = { type: 'string' }), /key/],
    ['a key with no name', (a) => (a.contributions[0].properties.dtx_example_ = { type: 'string' }), /key/],
    ['a key name over 64 characters', (a) => (a.contributions[0].properties[`dtx_example_${'a'.repeat(65)}`] = { type: 'string' }), /key/],
    ['a key with a newline, quoted safely', (a) => (a.contributions[0].properties['dtx_example_a\nb'] = { type: 'string' }), /invalid key "dtx_example_a\?b"/],
    ['no properties', (a) => (a.contributions[0].properties = {}), /propert/],
    ['a property that is not a schema record', (a) => (a.contributions[0].properties.dtx_example_kex = true), /propert/],
    ['a $ref', (a) => (a.contributions[0].properties.dtx_example_kex.$ref = '#/definitions/x'), /reference/],
    ['a nested $ref', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', properties: { a: { $ref: '#' } } }), /reference/],
    ['a $dynamicRef', (a) => (a.contributions[0].properties.dtx_example_kex.$dynamicRef = '#x'), /reference/],
    ['a $recursiveRef', (a) => (a.contributions[0].properties.dtx_example_kex.$recursiveRef = '#'), /reference/],
    ['a default', (a) => (a.contributions[0].properties.dtx_example_kex.default = 'a'), /default/],
    ['a nested default', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'array', items: { type: 'string', default: 'a' } }), /default/],
    // Keywords that give a schema an identity, which can clash with the class's own schema or another contribution's.
    ...(['$id', '$anchor', '$dynamicAnchor', '$schema', '$defs', 'definitions'] as const).flatMap(
      (keyword): [string, (a: any) => void, RegExp][] => [
        [`a ${keyword}`, (a) => (a.contributions[0].properties.dtx_example_kex[keyword] = keyword.endsWith('s') ? {} : 'x'), new RegExp(`\\${keyword}|${keyword}`)],
        [
          `a nested ${keyword}`,
          (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', properties: { a: { type: 'string', [keyword]: keyword.endsWith('s') ? {} : 'x' } } }),
          new RegExp(`\\${keyword}|${keyword}`),
        ],
      ],
    ),
    // The schema mistakes JSONForms' own compiler (createAjv) refuses, which would break every form of the class type.
    ['a type outside JSON Schema\'s seven', (a) => (a.contributions[0].properties.dtx_example_kex.type = 'strnig'), /type/],
    ['a type list holding one outside the seven', (a) => (a.contributions[0].properties.dtx_example_kex.type = ['string', 'strnig']), /type/],
    ['a type that is not a string or a list', (a) => (a.contributions[0].properties.dtx_example_kex.type = 7), /type/],
    ['a negative minLength', (a) => (a.contributions[0].properties.dtx_example_kex.minLength = -1), /minLength/],
    ['a maxLength that is not an integer', (a) => (a.contributions[0].properties.dtx_example_kex.maxLength = 1.5), /maxLength/],
    ['a minItems that is a string', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'array', minItems: '2' }), /minItems/],
    ['a negative maxItems', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'array', maxItems: -1 }), /maxItems/],
    ['a negative minProperties', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', minProperties: -1 }), /minProperties/],
    ['a maxProperties that is not an integer', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', maxProperties: 0.5 }), /maxProperties/],
    ['a required that is a string', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', required: 'x' }), /required/],
    ['a required holding a number', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', required: ['a', 1] }), /required/],
    ['an enum that is not a list', (a) => (a.contributions[0].properties.dtx_example_kex.enum = 'a'), /enum/],
    ['items that are a number', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'array', items: 3 }), /items/],
    ['an unterminated pattern', (a) => (a.contributions[0].properties.dtx_example_kex.pattern = '('), /pattern/],
    ['a pattern invalid with the u flag', (a) => (a.contributions[0].properties.dtx_example_kex.pattern = '\\p{Foo}'), /pattern/],
    ['a pattern that is not a string', (a) => (a.contributions[0].properties.dtx_example_kex.pattern = 5), /pattern/],
    ['a patternProperties key that does not compile', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', patternProperties: { '(': {} } }), /pattern/],
    // The same mistakes in a subschema.
    ['a bad type in a nested property', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', properties: { a: { type: 'strnig' } } }), /type/],
    ['a bad type in the items', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'array', items: { type: 'strnig' } }), /type/],
    ['a bad type in an anyOf branch', (a) => (a.contributions[0].properties.dtx_example_kex = { anyOf: [{ type: 'string' }, { type: 'strnig' }] }), /type/],
    ['a bad enum under not', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'string', not: { enum: 'a' } }), /enum/],
    ['a bad pattern in additionalProperties', (a) => (a.contributions[0].properties.dtx_example_kex = { type: 'object', additionalProperties: { type: 'string', pattern: '(' } }), /pattern/],
    [
      'a key in two contributions that share a class type',
      (a) =>
        a.contributions.push({
          classTypes: ['data', 'control'],
          properties: { dtx_example_kex: { type: 'string' } },
          category: { type: 'Category', label: 'Two', elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }] },
        }),
      /duplicate key/,
    ],
    ['a category of another type', (a) => (a.contributions[0].category.type = 'Group'), /category/],
    ['a category without a label', (a) => delete a.contributions[0].category.label, /category/],
    ['a category with an empty label', (a) => (a.contributions[0].category.label = ''), /category/],
    ['a category without elements', (a) => (a.contributions[0].category.elements = []), /category/],
    ['a category that is not a record', (a) => (a.contributions[0].category = 'x'), /category/],
    ['a scope on another prefix\'s key', (a) => a.contributions[0].category.elements.push({ type: 'Control', scope: '#/properties/dtx_other_a' }), /category/],
    ['a scope on a class key', (a) => a.contributions[0].category.elements.push({ type: 'Control', scope: '#/properties/tls_min_version' }), /category/],
    ['a scope on the root', (a) => a.contributions[0].category.elements.push({ type: 'Control', scope: '#' }), /category/],
    ['a scope that is not plain', (a) => a.contributions[0].category.elements.push({ type: 'Control', scope: '#/properties/dtx_example_kex.x' }), /category/],
    [
      'a rule outside its keys',
      (a) =>
        a.contributions[0].category.elements.push({
          type: 'Control',
          scope: '#/properties/dtx_example_kex',
          rule: { effect: 'HIDE', condition: { scope: '#/properties/tls_min_version', schema: {} } },
        }),
      /category/,
    ],
    ['a Control without a scope', (a) => a.contributions[0].category.elements.push({ type: 'Control' }), /category/],
    ['a Label', (a) => a.contributions[0].category.elements.push({ type: 'Label', text: 'Leave it empty.' }), /category/],
    ['an empty layout', (a) => a.contributions[0].category.elements.push({ type: 'HorizontalLayout', elements: [] }), /category/],
    ['a category option the merge does not serve', (a) => (a.contributions[0].category.options = { collapsed: true }), /category/],
    ['a guide entry for a key it does not contribute', (a) => a.contributions[0].guide.push({ option_name: 'dtx_example_other' }), /guide/],
    ['a guide entry that is not a record', (a) => a.contributions[0].guide.push('x'), /guide/],
    ['a guide that is not a list', (a) => (a.contributions[0].guide = { x: 1 }), /guide/],
  ];

  describe.each(rejected)('rejects the whole module for %s', (_name, change, reason) => {
    it('with the module and the reason', () => {
      const answer = valid();
      answer.contributions.push({ ...valid().contributions[0], classTypes: ['control'] });
      change(answer);
      const out = run(['mod-a', answer]);
      expect(out.accepted).toEqual([]);
      expect(out.rejected).toHaveLength(1);
      expect(out.rejected[0].moduleName).toBe('mod-a');
      expect(out.rejected[0].reason).toMatch(reason);
    });
  });

  it('accepts the schema keywords used correctly, and properties named like keywords', () => {
    const answer = valid();
    answer.contributions[0].properties.dtx_example_owner = {
      type: ['string', 'null'],
      minLength: 0,
      maxLength: 200,
      pattern: '^\\p{L}[\\p{L} ]*$',
    };
    answer.contributions[0].properties.dtx_example_kex = {
      type: 'object',
      required: ['type'],
      minProperties: 1,
      properties: {
        // Property names, not keywords: their values are schemas.
        type: { type: 'string', enum: ['a', 'b'] },
        required: { type: 'boolean' },
        pattern: { type: 'string' },
        enum: { type: 'array', items: true, minItems: 0, maxItems: 3 },
        items: { type: 'array', items: { type: 'integer' } },
      },
      patternProperties: { '^x_[a-z]+$': { type: 'string' } },
    };
    const out = run(['mod-a', answer]);
    expect(out.rejected).toEqual([]);
    expect(out.accepted).toHaveLength(1);
  });

  describe('a bounded answer', () => {
    /** A schema whose two branches share one subobject at every level: small in memory, 2^(levels+1) values to walk. */
    const shared = (levels: number) => {
      let value: any = { type: 'string' };
      for (let i = 0; i < levels; i++) value = { type: 'object', properties: { a: value, b: value } };
      return value;
    };

    it('rejects an answer that walks to more than 10000 values, counting a shared subobject each time', () => {
      const answer = valid();
      // 12 levels stay inside the depth limit (two nesting levels each) and walk to about 24000 values.
      answer.contributions[0].properties.dtx_example_kex = shared(12);
      const out = run(['mod-a', answer]);
      expect(out.accepted).toEqual([]);
      expect(out.rejected[0].reason).toMatch(/10000 values/);
      expect(snapshotAnswer(answer)).toEqual({ reason: expect.stringMatching(/10000 values/) });
    });

    it('stops a walk of billions of values after the first 10000', () => {
      // 16 levels, each a list of four references to the next: small in memory and inside the depth limit, but about
      // 4^16 (4.3 billion) values to walk. Without the budget this would not finish; with it, 10000 values decide.
      let value: any = 'x';
      for (let i = 0; i < 16; i++) value = [value, value, value, value];
      const answer = valid();
      answer.contributions[0].properties.dtx_example_kex.examples = value;
      expect(snapshotAnswer(answer)).toEqual({ reason: expect.stringMatching(/10000 values/) });
      expect(run(['mod-a', answer]).rejected[0].reason).toMatch(/10000 values/);
    });

    it('rejects a list of more than 10000 values, and accepts one of 9000', () => {
      const answer = valid();
      answer.contributions[0].properties.dtx_example_owner.enum = Array.from({ length: 10_001 }, (_v, i) => `v${i}`);
      expect(run(['mod-a', answer]).rejected[0].reason).toMatch(/10000 values/);
      answer.contributions[0].properties.dtx_example_owner.enum = Array.from({ length: 9_000 }, (_v, i) => `v${i}`);
      expect(run(['mod-a', answer]).rejected).toEqual([]);
    });

    it('rejects a string past the size cap before copying it', () => {
      const answer = valid();
      answer.contributions[0].properties.dtx_example_owner.description = 'x'.repeat(300 * 1024);
      expect(run(['mod-a', answer]).rejected[0].reason).toMatch(/262144 characters/);
      expect(snapshotAnswer(answer)).toEqual({ reason: expect.stringMatching(/262144 characters/) });
    });

    it('rejects an answer whose JSON is past the size cap, and accepts one under it', () => {
      const answer = valid();
      // 5000 strings of 50 characters: under the cap as characters, over it as JSON with its quotes and commas.
      answer.contributions[0].properties.dtx_example_owner.enum = Array.from({ length: 5_000 }, (_v, i) => `${i}`.padStart(50, 'v'));
      expect(snapshotAnswer(answer)).toEqual({ reason: expect.stringMatching(/262144 characters/) });
      expect(run(['mod-a', answer]).rejected[0].reason).toMatch(/262144 characters/);
      answer.contributions[0].properties.dtx_example_owner.enum = Array.from({ length: 4_000 }, (_v, i) => `${i}`.padStart(50, 'v'));
      expect(snapshotAnswer(answer)).toEqual({ answer: expect.any(Object) });
      expect(run(['mod-a', answer]).rejected).toEqual([]);
    });
  });

  it('rejects an answer that is not a record at all', () => {
    for (const answer of [null, 'x', 7, [valid()]]) {
      const out = run(['mod-a', answer]);
      expect(out.accepted).toEqual([]);
      expect(out.rejected.map((r) => r.moduleName)).toEqual(['mod-a']);
    }
  });

  describe('a prefix claimed by two modules', () => {
    it('rejects both, whatever the order, and leaves a third alone', () => {
      for (const order of [
        [['mod-a', valid()], ['mod-b', valid()], ['mod-c', valid('other')]],
        [['mod-c', valid('other')], ['mod-b', valid()], ['mod-a', valid()]],
      ] as [string, unknown][][]) {
        const out = run(...order);
        expect(out.accepted.map((c) => c.prefix)).toEqual(['other']);
        expect(out.rejected.map((r) => r.moduleName).sort()).toEqual(['mod-a', 'mod-b']);
        for (const r of out.rejected) {
          expect(r.reason).toMatch(/prefix/);
          expect(r.prefix).toBe('example');
        }
      }
    });

    it('counts only modules that pass on their own: an invalid claim does not block a valid one', () => {
      const broken = valid();
      broken.contributions[0].classTypes = ['issue'];
      const out = run(['mod-a', broken], ['mod-b', valid()]);
      expect(out.accepted.map((c) => c.prefix)).toEqual(['example']);
      expect(out.rejected.map((r) => r.moduleName)).toEqual(['mod-a']);
    });
  });

  describe('agrees with the merge', () => {
    it('everything it accepts is served exactly as declared', () => {
      const { accepted } = run(['mod-a', valid()], ['mod-b', valid('other')]);
      for (const classType of ['dataFlow', 'data']) {
        const merged: any = withContributedFields(minimal(), classType, accepted);
        expect(merged.schema.properties).toEqual({ ...valid().contributions[0].properties, ...valid('other').contributions[0].properties });
        expect(merged.uischema.elements).toEqual([valid().contributions[0].category, valid('other').contributions[0].category]);
        const guide = JSON.parse(withContributedContent('guide', '[]', classType, accepted)) as any[];
        expect(guide.map((e) => e.option_name)).toEqual(['dtx_example_kex', 'dtx_other_kex']);
      }
    });

    it('a duplicated prefix is left out at both layers', () => {
      expect(run(['mod-a', valid()], ['mod-b', valid()]).accepted).toEqual([]);
      const template = minimal();
      expect(withContributedFields(template, 'dataFlow', [valid(), valid()])).toBe(template);
    });

    // The prefixes the registry accepts are the prefixes the merge serves from the same answers, in the same order.
    const claimTable: [string, string[]][] = [
      ['one prefix', ['example']],
      ['distinct prefixes out of order', ['other', 'example', 'abc']],
      ['a prefix claimed twice beside another', ['example', 'other', 'example']],
      ['a prefix claimed three times', ['other', 'example', 'example', 'example']],
      ['two prefixes each claimed twice', ['example', 'other', 'other', 'example']],
    ];
    it.each(claimTable)('the same prefixes: %s', (_name, claimed) => {
      const answers = claimed.map((prefix, i): [string, unknown] => [`mod-${i}`, valid(prefix)]);
      const accepted = run(...answers).accepted.map((c) => c.prefix);
      const merged: any = withContributedFields(minimal(), 'dataFlow', answers.map(([, a]) => a) as any);
      const served = Object.keys(merged.schema.properties)
        .map((key) => key.split('_')[1])
        .filter((prefix, i, all) => all.indexOf(prefix) === i);
      expect(served).toEqual(accepted);
    });
  });
});

// Link contributions

const astral = String.fromCodePoint(0x1f600);
const bidi = String.fromCodePoint(0x202e);
const zeroWidth = String.fromCodePoint(0x200b);
/** `n` code points, each a character outside the BMP, so UTF-16 length is twice the count. */
const wide = (n: number) => astral.repeat(n);

/** A valid link contribution under `prefix`: an enum column, a dependent text with templates, a code and a count. */
function link(prefix = 'example'): any {
  const k = (name: string) => `dtx_${prefix}_${name}`;
  return {
    target: 'dataItemHolder',
    label: 'Example link',
    properties: {
      [k('level')]: {
        type: 'string',
        title: 'Level',
        description: 'How it is protected.',
        oneOf: [
          { const: 'none', title: 'None' },
          { const: 'weak', title: `Weak: ${'a'.repeat(150)}` },
          { const: 'strong', title: 'Strong' },
          { const: 'skip', title: 'Not applicable' },
        ],
      },
      [k('reason')]: { type: 'string', title: 'Reason', maxLength: 300 },
      [k('reason_code')]: {
        type: 'string',
        title: 'Reason code',
        oneOf: [
          { const: 'first', title: 'First template' },
          { const: 'second', title: 'Second template' },
          { const: 'other', title: 'Typed text' },
        ],
      },
      [k('count')]: { type: 'integer', title: 'Count', minimum: 0, maximum: 10 },
      [k('checked')]: { type: 'boolean', title: 'Checked' },
    },
    columns: [k('level')],
    shortLabels: { [k('level')]: { none: 'None', weak: 'Weak', strong: 'Strong', skip: 'N/A' } },
    gapHolderTypes: ['STORE', 'BOUNDARY'],
    optionalHint: 'Optional on this holder.',
    weakestFirst: { [k('level')]: ['none', 'weak', 'strong', 'skip'], [k('reason_code')]: ['other', 'first', 'second'] },
    incompleteWhen: [{ key: k('level'), equals: ['skip'], missing: k('reason'), note: 'Give a reason.' }],
    showWhen: { [k('reason')]: { key: k('level'), equals: ['skip'] } },
    suggestions: {
      [k('reason')]: {
        codeKey: k('reason_code'),
        otherCode: 'other',
        items: [
          { text: 'The first template text', code: 'first' },
          { text: 'The second template text', code: 'second' },
        ],
      },
    },
    guide: [{ option_name: k('level'), option_description: 'Read it from the settings.', how_to_obtain: [{ instruction: 'Open the settings.' }] }],
  };
}

const linkOnly = (prefix = 'example', ...links: any[]) => ({ prefix, contributions: [], linkContributions: links.length > 0 ? links : [link(prefix)] });

/** The reason a link-only answer holding `c` is rejected with, or null when it is accepted. */
function linkReason(c: any): string | null {
  const out = run(['mod-a', linkOnly('example', c)]);
  return out.rejected[0]?.reason ?? null;
}

const LEVEL = 'dtx_example_level';
const REASON = 'dtx_example_reason';
const CODE = 'dtx_example_reason_code';
const COUNT = 'dtx_example_count';
const CHECKED = 'dtx_example_checked';

describe('validateContributions: link contributions', () => {
  describe('accepts', () => {
    it('a valid link contribution, as an equal, deeply frozen copy', () => {
      const out = run(['mod-a', linkOnly()]);
      expect(out.rejected).toEqual([]);
      expect(out.accepted).toEqual([linkOnly()]);
      expect(isDeepFrozen(out.accepted)).toBe(true);
    });

    it('an answer with only link contributions, or with both kinds', () => {
      expect(run(['mod-a', linkOnly()]).accepted).toHaveLength(1);
      expect(run(['mod-a', { ...valid(), linkContributions: [link()] }]).accepted).toHaveLength(1);
    });

    it('value titles up to 200 code points, and a field title of 120', () => {
      const c = link();
      c.properties[LEVEL].oneOf[1].title = wide(200);
      c.properties[LEVEL].title = wide(120);
      expect(linkReason(c)).toBeNull();
    });

    it('a value named __proto__ that has its own short label, and serves it back equal', () => {
      // Built from JSON text: an object literal's __proto__ would set the prototype, not a key.
      const text = JSON.stringify(linkOnly()).split('"skip"').join('"__proto__"');
      const answer = JSON.parse(text);
      expect(Object.prototype.hasOwnProperty.call(answer.linkContributions[0].shortLabels[LEVEL], '__proto__')).toBe(true);
      const out = run(['mod-a', answer]);
      expect(out.rejected).toEqual([]);
      expect(JSON.stringify(out.accepted[0])).toBe(text);
      const served = linkFieldContributions(out.accepted)[0].contribution as any;
      expect(Object.prototype.hasOwnProperty.call(served.shortLabels[LEVEL], '__proto__')).toBe(true);
      expect(served.shortLabels[LEVEL].__proto__).toBe('N/A');
    });

    it('an enum column with six values, two of whose titles are between 120 and 200 code points', () => {
      const c = link();
      c.properties[LEVEL].oneOf = [
        { const: 'none', title: 'None' },
        { const: 'weak', title: `Weak: ${'a'.repeat(124)}` },
        { const: 'fair', title: `Fair: ${'b'.repeat(184)}` },
        { const: 'good', title: 'Good' },
        { const: 'strong', title: 'Strong' },
        { const: 'skip', title: 'Not applicable' },
      ];
      c.shortLabels[LEVEL] = { none: 'None', weak: 'Weak', fair: 'Fair', good: 'Good', strong: 'Strong', skip: 'N/A' };
      c.weakestFirst[LEVEL] = ['none', 'weak', 'fair', 'good', 'strong', 'skip'];
      expect(linkReason(c)).toBeNull();
    });

    it('an incompleteWhen entry with no missing key, beside one that names it, served back equal', () => {
      const c = link();
      c.incompleteWhen.push({ key: LEVEL, equals: ['weak'], note: 'Weak is not settled.' });
      expect(linkReason(c)).toBeNull();
      const out = run(['mod-a', linkOnly('example', c)]);
      expect(out.accepted[0].linkContributions![0].incompleteWhen).toEqual(c.incompleteWhen);
      expect(out.accepted[0].linkContributions![0].incompleteWhen![1]).not.toHaveProperty('missing');
    });

    it('a label and a value title with emoji and their variation selectors', () => {
      const c = link();
      c.label = `Example ${String.fromCodePoint(0x1f6e1, 0xfe0f)}`;
      c.properties[LEVEL].oneOf[2].title = `Strong ${String.fromCodePoint(0x2764, 0xfe0f)}`;
      expect(linkReason(c)).toBeNull();
    });

    it('display texts at their limits', () => {
      const c = link();
      c.label = wide(48);
      c.shortLabels[LEVEL].none = wide(24);
      c.properties[LEVEL].description = wide(200);
      c.optionalHint = wide(200);
      c.incompleteWhen[0].note = wide(200);
      c.guide[0].option_description = wide(2000);
      expect(linkReason(c)).toBeNull();
    });

    it('leaves class templates byte-identical', () => {
      const plain = run(['mod-a', valid()]).accepted;
      const withLinks = run(['mod-a', { ...valid(), linkContributions: [link()] }]).accepted;
      const template = JSON.stringify(minimal());
      for (const classType of CONTRIBUTABLE_CLASS_TYPES) {
        expect(withContributedContent('template', template, classType, withLinks)).toBe(withContributedContent('template', template, classType, plain));
        expect(withContributedContent('guide', '[]', classType, withLinks)).toBe(withContributedContent('guide', '[]', classType, plain));
      }
    });

    it('judged enum keys with their no-finding values, served back equal', () => {
      const c = link();
      c.judged = [LEVEL, CODE];
      // The no-finding answers are the strongest end of the key's order.
      c.weakestFirst[LEVEL] = ['weak', 'strong', 'none', 'skip'];
      c.noFinding = { [LEVEL]: ['skip', 'none'] };
      expect(linkReason(c)).toBeNull();
      const out = run(['mod-a', linkOnly('example', c)]);
      expect(out.accepted[0].linkContributions![0]).toEqual(c);
    });

    it('a value named unrecorded on a key that is not judged', () => {
      const c = link();
      c.properties[CODE].oneOf[2].const = 'unrecorded';
      c.weakestFirst[CODE] = ['unrecorded', 'first', 'second'];
      c.suggestions[REASON].otherCode = 'unrecorded';
      c.judged = [LEVEL];
      expect(linkReason(c)).toBeNull();
    });

    it('several rules that name one key, and judged names with digits and underscores', () => {
      const c = link();
      c.showWhen[CODE] = { key: LEVEL, equals: ['skip'] };
      c.showWhen[COUNT] = { key: LEVEL, equals: ['weak', 'strong'] };
      c.judged = [LEVEL, CODE];
      expect(linkReason(c)).toBeNull();
    });
  });

  describe('rejects', () => {
    it('an answer with neither kind, and a linkContributions that is not a list', () => {
      expect(run(['mod-a', { prefix: 'example', contributions: [] }]).accepted).toEqual([]);
      expect(run(['mod-a', { prefix: 'example', contributions: [], linkContributions: [] }]).accepted).toEqual([]);
      expect(run(['mod-a', { ...valid(), linkContributions: {} }]).rejected[0].reason).toMatch(/linkContributions must be a list/);
    });

    it('a link-only answer whose prefix another module claims too, for both, and leaves a third alone', () => {
      const out = run(['mod-a', linkOnly()], ['mod-b', linkOnly()], ['mod-c', linkOnly('other')]);
      expect(out.accepted.map((c) => c.prefix)).toEqual(['other']);
      expect(out.rejected.map((r) => r.moduleName).sort()).toEqual(['mod-a', 'mod-b']);
    });

    // Each case breaks one rule of a valid contribution; the reason names where, never the value.
    const cases: [string, (c: any) => void, RegExp][] = [
      ['an unknown member', (c) => (c.extra = 1), /unknown member "extra"/],
      ['a missing required member', (c) => delete c.weakestFirst, /weakestFirst is missing/],
      ['another target', (c) => (c.target = 'dataFlow'), /target must be/],
      ['an empty properties', (c) => (c.properties = {}), /properties must be a non-empty record/],
      ['a key of another prefix', (c) => (c.properties.dtx_other_x = { type: 'boolean', title: 'X' }), /invalid key "dtx_other_x"/],
      ['a key with no name', (c) => (c.properties.dtx_example_ = { type: 'boolean', title: 'X' }), /invalid key/],
      ['a constructor key', (c) => (c.properties.constructor = { type: 'boolean', title: 'X' }), /invalid key "constructor"/],
      ['a key with a newline, quoted safely', (c) => (c.properties['dtx_example_a\nb'] = { type: 'boolean', title: 'X' }), /invalid key "dtx_example_a\?b"/],
      ['a type list', (c) => (c.properties[CHECKED].type = ['boolean', 'null']), /type must be one of/],
      ['an object type', (c) => (c.properties[CHECKED].type = 'object'), /type must be one of/],
      ['oneOf on a number', (c) => (c.properties[COUNT].oneOf = [{ const: 'a', title: 'A' }]), /oneOf is allowed on a string only/],
      ['a value with a third member', (c) => (c.properties[LEVEL].oneOf[0].extra = 1), /value 0 must be exactly/],
      ['a value with no title', (c) => delete c.properties[LEVEL].oneOf[0].title, /value 0 must be exactly/],
      ['an empty value title', (c) => (c.properties[LEVEL].oneOf[0].title = ' '), /title of value 0 is empty/],
      ['a field with no title', (c) => delete c.properties[CHECKED].title, /title is not a string/],
      ['an empty value', (c) => (c.properties[LEVEL].oneOf[0].const = ''), /value 0 must be a non-blank string/],
      ['a blank value', (c) => (c.properties[LEVEL].oneOf[0].const = '   '), /value 0 must be a non-blank string/],
      ['a __proto__ key', (c) => Object.defineProperty(c.properties, '__proto__', { value: { type: 'boolean', title: 'X' }, enumerable: true }), /invalid key "__proto__"/],
      ['a key of no prefix', (c) => (c.properties.dtx_x = { type: 'boolean', title: 'X' }), /invalid key "dtx_x"/],
      ['a value normalisation changes', (c) => (c.properties[LEVEL].oneOf[0].const = 'a\tb'), /unchanged by normalisation/],
      ['a value given twice', (c) => (c.properties[LEVEL].oneOf[1].const = 'none'), /value 1 is given twice/],
      ['a value past 64 code points', (c) => (c.properties[LEVEL].oneOf[0].const = 'a'.repeat(65)), /at most 64 code points/],
      ['a text with no maxLength', (c) => delete c.properties[REASON].maxLength, /maxLength must be an integer from 1 to 2000/],
      ['a text with a maxLength over 2000', (c) => (c.properties[REASON].maxLength = 2001), /maxLength must be/],
      ['a bound that is not a number', (c) => (c.properties[COUNT].minimum = '0'), /minimum must be a finite number/],
      ['a minimum above the maximum', (c) => (c.properties[COUNT].minimum = 11), /minimum is above maximum/],
      ['a field title of 121 code points', (c) => (c.properties[LEVEL].title = wide(121)), /title is longer than 120/],
      ['a value title of 201 code points', (c) => (c.properties[LEVEL].oneOf[0].title = wide(201)), /title of value 0 is longer than 200/],
      ['a description of 201 code points', (c) => (c.properties[LEVEL].description = wide(201)), /description is longer than 200/],
      ['a blank description', (c) => (c.properties[LEVEL].description = '  '), /its description is empty/],
      ['an empty description', (c) => (c.properties[LEVEL].description = ''), /its description is empty/],
      ['a label with a Hangul filler', (c) => (c.label = `Ex${String.fromCodePoint(0x3164)}ample`), /label holds a character/],
      ['a label with a bidi override', (c) => (c.label = `Ex${bidi}ample`), /label holds a character/],
      ['a label with a newline', (c) => (c.label = 'Ex\nample'), /label holds a character/],
      ['a label of 49 code points', (c) => (c.label = wide(49)), /label is longer than 48/],
      ['a short label with a zero-width space', (c) => (c.shortLabels[LEVEL].none = `No${zeroWidth}ne`), /short label .* value 0 holds a character/],
      ['a short label of 25 code points', (c) => (c.shortLabels[LEVEL].none = wide(25)), /short label .* is longer than 24/],
      ['a value title with a bidi override', (c) => (c.properties[LEVEL].oneOf[2].title = `St${bidi}rong`), /title of value 2 holds a character/],
      ['a hint with a bidi override', (c) => (c.optionalHint = `Op${bidi}tional`), /optional hint holds a character/],
      ['a note with a newline', (c) => (c.incompleteWhen[0].note = 'Give\na reason'), /note of incompleteWhen entry 0 holds a character/],
      ['a suggestion text with a bidi override', (c) => (c.suggestions[REASON].items[0].text = `Fi${bidi}rst`), /suggestion 0 .* holds a character/],
      ['a suggestion text past the target maxLength', (c) => (c.suggestions[REASON].items[0].text = 'a'.repeat(301)), /suggestion 0 .* is longer than 300/],
      ['a column that is not an enum key', (c) => (c.columns = [REASON]), /column "dtx_example_reason" is not an enum key/],
      ['a column given twice', (c) => (c.columns = [LEVEL, LEVEL]), /a column is given twice/],
      ['short labels for a key that is not a column', (c) => (c.shortLabels[CODE] = { first: 'F', second: 'S', other: 'O' }), /exactly the columns' keys/],
      ['short labels that miss a value', (c) => delete c.shortLabels[LEVEL].skip, /cover exactly its values/],
      ['short labels with an extra value', (c) => (c.shortLabels[LEVEL].extra = 'E'), /cover exactly its values/],
      ['weakestFirst missing an enum key', (c) => delete c.weakestFirst[CODE], /weakestFirst must have exactly the enum keys/],
      ['weakestFirst for a text key', (c) => (c.weakestFirst[REASON] = []), /weakestFirst must have exactly the enum keys/],
      ['weakestFirst that is not a permutation', (c) => (c.weakestFirst[LEVEL] = ['none', 'none', 'strong', 'skip']), /must order exactly its values/],
      ['a gap holder type outside the list', (c) => (c.gapHolderTypes = ['DATA_FLOW']), /gapHolderTypes must be distinct holder types/],
      ['a gap holder type twice', (c) => (c.gapHolderTypes = ['STORE', 'STORE']), /gapHolderTypes must be distinct/],
      ['an incompleteWhen entry with an unknown member', (c) => (c.incompleteWhen[0].extra = 1), /incompleteWhen entry 0 must be exactly/],
      ['an incompleteWhen value outside the enum', (c) => (c.incompleteWhen[0].equals = ['nope']), /incompleteWhen entry 0 must name an enum key/],
      ['an incompleteWhen missing key outside', (c) => (c.incompleteWhen[0].missing = 'dtx_example_gone'), /names a missing key outside/],
      ['an incompleteWhen missing key that is not a string', (c) => (c.incompleteWhen[0].missing = 5), /incompleteWhen entry 0 must be exactly/],
      ['an incompleteWhen missing key that is null', (c) => (c.incompleteWhen[0].missing = null), /incompleteWhen entry 0 must be exactly/],
      [
        'an incompleteWhen entry with no missing key and a note with a newline',
        (c) => (c.incompleteWhen[0] = { key: LEVEL, equals: ['skip'], note: 'Give\na reason' }),
        /note of incompleteWhen entry 0 holds a character/,
      ],
      [
        'an incompleteWhen entry with no missing key and a value outside the enum',
        (c) => (c.incompleteWhen[0] = { key: LEVEL, equals: ['nope'], note: 'Give a reason.' }),
        /incompleteWhen entry 0 must name an enum key/,
      ],
      ['a showWhen value with an unknown member', (c) => (c.showWhen[REASON].extra = 1), /showWhen "dtx_example_reason" must be exactly/],
      ['a showWhen for a key outside', (c) => (c.showWhen.dtx_example_gone = { key: LEVEL, equals: ['skip'] }), /showWhen names "dtx_example_gone"/],
      ['a showWhen on a text key', (c) => (c.showWhen[REASON] = { key: REASON, equals: ['x'] }), /must name an enum key/],
      [
        'a showWhen that depends on its own key',
        (c) => {
          delete c.showWhen[REASON];
          c.showWhen[LEVEL] = { key: LEVEL, equals: ['skip'] };
        },
        /showWhen "dtx_example_level" names "dtx_example_level", which has a rule of its own: rules are one level deep/,
      ],
      [
        'show rules two levels deep',
        (c) => {
          c.showWhen[CODE] = { key: LEVEL, equals: ['skip'] };
          c.showWhen[COUNT] = { key: CODE, equals: ['first'] };
        },
        /showWhen "dtx_example_count" names "dtx_example_reason_code", which has a rule of its own/,
      ],
      [
        'show rules that form a cycle',
        (c) => {
          c.showWhen[LEVEL] = { key: CODE, equals: ['first'] };
          c.showWhen[CODE] = { key: LEVEL, equals: ['none'] };
        },
        // The first rule met names a key with a rule: a cycle is two levels deep wherever it is entered.
        /showWhen "dtx_example_reason" names "dtx_example_level", which has a rule of its own/,
      ],
      [
        'a judged key whose name starts with a digit',
        (c) => {
          c.properties.dtx_example_1st = { type: 'string', title: 'First', oneOf: [{ const: 'a', title: 'A' }] };
          c.weakestFirst.dtx_example_1st = ['a'];
          c.judged = ['dtx_example_1st'];
        },
        /judged "dtx_example_1st" must have a name that starts with a letter and is not a Rego keyword/,
      ],
      [
        'a judged key named after a Rego keyword',
        (c) => {
          c.properties.dtx_example_if = { type: 'string', title: 'If', oneOf: [{ const: 'a', title: 'A' }] };
          c.weakestFirst.dtx_example_if = ['a'];
          c.judged = ['dtx_example_if'];
        },
        /judged "dtx_example_if" must have a name that starts with a letter and is not a Rego keyword/,
      ],
      ['a judged that is not a list', (c) => (c.judged = LEVEL), /judged must be a non-empty list of keys/],
      ['an empty judged', (c) => (c.judged = []), /judged must be a non-empty list of keys/],
      ['a judged key given twice', (c) => (c.judged = [LEVEL, LEVEL]), /judged names "dtx_example_level" twice/],
      ['a judged text key', (c) => (c.judged = [REASON]), /judged "dtx_example_reason" is not an enum key of this contribution/],
      ['a judged number key', (c) => (c.judged = [COUNT]), /judged "dtx_example_count" is not an enum key/],
      ['a judged key outside', (c) => (c.judged = ['dtx_example_gone']), /judged "dtx_example_gone" is not an enum key/],
      [
        'a judged key with a value named unrecorded',
        (c) => {
          c.properties[CODE].oneOf[2].const = 'unrecorded';
          c.weakestFirst[CODE] = ['unrecorded', 'first', 'second'];
          c.suggestions[REASON].otherCode = 'unrecorded';
          c.judged = [CODE];
        },
        /judged "dtx_example_reason_code" has a value named "unrecorded"/,
      ],
      [
        'a judged key whose controlling key is not judged',
        (c) => {
          c.showWhen[CODE] = { key: LEVEL, equals: ['skip'] };
          c.judged = [CODE];
        },
        /judged "dtx_example_reason_code" depends on "dtx_example_level", which is not judged/,
      ],
      [
        'a noFinding answer weaker than another answer of its key',
        (c) => ((c.judged = [LEVEL]), (c.noFinding = { [LEVEL]: ['none'] })),
        /noFinding of "dtx_example_level" must be the strongest answers in its weakestFirst/,
      ],
      [
        'noFinding answers that are not all at the strong end',
        (c) => ((c.judged = [LEVEL]), (c.noFinding = { [LEVEL]: ['skip', 'weak'] })),
        /noFinding of "dtx_example_level" must be the strongest answers in its weakestFirst/,
      ],
      ['a noFinding that is not a record', (c) => ((c.judged = [LEVEL]), (c.noFinding = [LEVEL])), /noFinding must map keys to lists of values/],
      ['a noFinding with a value list that is not one', (c) => ((c.judged = [LEVEL]), (c.noFinding = { [LEVEL]: 'skip' })), /noFinding must map keys to lists of values/],
      ['a noFinding without judged', (c) => (c.noFinding = { [LEVEL]: ['skip'] }), /noFinding names "dtx_example_level", which is not judged/],
      ['a noFinding for a key that is not judged', (c) => ((c.judged = [CODE]), (c.noFinding = { [LEVEL]: ['skip'] })), /noFinding names "dtx_example_level", which is not judged/],
      ['a noFinding with no values', (c) => ((c.judged = [LEVEL]), (c.noFinding = { [LEVEL]: [] })), /noFinding of "dtx_example_level" must be distinct values of the key/],
      ['a noFinding value outside the key', (c) => ((c.judged = [LEVEL]), (c.noFinding = { [LEVEL]: ['nope'] })), /noFinding of "dtx_example_level" must be distinct values of the key/],
      ['a noFinding value twice', (c) => ((c.judged = [LEVEL]), (c.noFinding = { [LEVEL]: ['skip', 'skip'] })), /noFinding of "dtx_example_level" must be distinct values of the key/],
      ['an incompleteWhen that names its own key as missing', (c) => (c.incompleteWhen[0].missing = LEVEL), /incompleteWhen entry 0 names its own key as missing/],
      ['a suggestion with an unknown member', (c) => (c.suggestions[REASON].extra = 1), /must be exactly \{ codeKey, otherCode, items \}/],
      ['a suggestion item with an unknown member', (c) => (c.suggestions[REASON].items[0].extra = 1), /each item exactly \{ text, code \}/],
      ['suggestions for an enum key', (c) => (c.suggestions[LEVEL] = c.suggestions[REASON]), /must target a text key/],
      ['a codeKey that is not an enum', (c) => (c.suggestions[REASON].codeKey = COUNT), /must name an enum codeKey/],
      ['an item code outside the codeKey', (c) => (c.suggestions[REASON].items[0].code = 'nope'), /use a code outside/],
      ['an otherCode outside the codeKey', (c) => (c.suggestions[REASON].otherCode = 'nope'), /use a code outside/],
      ['a guide entry for another key', (c) => (c.guide[0].option_name = 'dtx_example_gone'), /guide entry 0 is not a record for one of its keys/],
      ['a guide string with a bidi override, nested', (c) => (c.guide[0].how_to_obtain[0].instruction = `Op${bidi}en`), /guide entry 0 holds a character/],
      ['a guide string of 2001 code points', (c) => (c.guide[0].option_description = wide(2001)), /guide entry 0 holds a text longer than 2000/],
    ];
    it.each(cases)('%s', (_name, breakIt, reason) => {
      const c = link();
      breakIt(c);
      const out = run(['mod-a', linkOnly('example', c)], ['mod-b', valid('other')]);
      expect(out.accepted.map((a) => a.prefix)).toEqual(['other']);
      expect(out.rejected).toHaveLength(1);
      expect(out.rejected[0].reason).toMatch(/^link contribution 0/);
      expect(out.rejected[0].reason).toMatch(reason);
      // The value never reaches the reason: no character a value above carries, and none of their plain texts.
      expect([...out.rejected[0].reason].every((ch) => ch >= ' ' && ch <= '~')).toBe(true);
      for (const text of ['nope', 'aaaa', 'Give', 'none']) expect(out.rejected[0].reason).not.toContain(text);
    });

    // A member held as undefined is not plain JSON: the answer is refused before its link contributions are read, so an
    // incompleteWhen entry never reaches the link check with `missing` present but undefined.
    it('an incompleteWhen missing key held as undefined, as not plain JSON', () => {
      const c = link();
      c.incompleteWhen[0].missing = undefined;
      const out = run(['mod-a', linkOnly('example', c)]);
      expect(out.accepted).toEqual([]);
      expect(out.rejected).toHaveLength(1);
      expect(out.rejected[0].reason).toMatch(/^not plain JSON data/);
    });

    // Invisible characters that can pass for a blank or hide text: each is refused in display text.
    const invisible = [0xad, 0x34f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x2800, 0x3164, 0xffa0, 0xfff9, 0xfffa, 0xfffb].map(
      (codePoint) => [codePoint.toString(16).toUpperCase().padStart(4, '0'), codePoint] as const,
    );
    it.each(invisible)('a label holding U+%s', (_hex, codePoint) => {
      const c = link();
      c.label = `Ex${String.fromCodePoint(codePoint)}ample`;
      expect(linkReason(c)).toMatch(/^link contribution 0: the label holds a character that cannot be shown$/);
    });

    // A schema keyword outside a field's allow-list never reaches the form or the write.
    const keywords: [string, string, unknown][] = [
      ['if', CHECKED, { const: true }],
      ['then', CHECKED, {}],
      ['else', CHECKED, {}],
      ['dependentSchemas', CHECKED, {}],
      ['prefixItems', CHECKED, []],
      ['contains', CHECKED, {}],
      ['propertyNames', CHECKED, {}],
      ['unevaluatedProperties', CHECKED, false],
      ['additionalItems', CHECKED, false],
      ['pattern', REASON, '^a$'],
      ['format', REASON, 'email'],
      ['minLength', REASON, 1],
      ['multipleOf', COUNT, 2],
      ['exclusiveMinimum', COUNT, 0],
      ['enum', REASON, ['a']],
      ['const', REASON, 'a'],
      ['items', CHECKED, {}],
      ['properties', CHECKED, {}],
      ['readOnly', CODE, true],
      ['default', CHECKED, true],
      ['$ref', CHECKED, '#/x'],
      ['maxLength', LEVEL, 10],
      ['minimum', REASON, 0],
    ];
    it.each(keywords)('the keyword %s on %s', (keyword, key, value) => {
      const c = link();
      c.properties[key][keyword] = value;
      expect(linkReason(c)).toContain(`property "${key}" holds "${keyword}"`);
    });

    it('a value named constructor with no short label of its own, refused by the same-set check over own keys', () => {
      const c = link();
      c.properties[LEVEL].oneOf[3].const = 'constructor';
      c.weakestFirst[LEVEL] = ['none', 'weak', 'strong', 'constructor'];
      delete c.shortLabels[LEVEL].skip;
      expect(linkReason(c)).toMatch(/short labels of "dtx_example_level"/);
    });

    it('a key declared by two link contributions of one module', () => {
      const out = run(['mod-a', linkOnly('example', link(), link())]);
      expect(out.rejected[0].reason).toMatch(/link contribution 1: key "dtx_example_level" is declared by another/);
    });
  });
});

describe('linkFieldContributions', () => {
  it('serves each accepted link contribution in prefix order, with the guide sentence, deeply frozen', () => {
    const { accepted } = run(['mod-a', linkOnly('other')], ['mod-b', { ...valid(), linkContributions: [link()] }], ['mod-c', valid('abc')]);
    const served = linkFieldContributions(accepted);
    expect(served.map((s) => s.prefix)).toEqual(['example', 'other']);
    expect(served[0].contribution.guide).toEqual(link().guide.map(withGuideSentence));
    expect(served[0].contribution.properties).toEqual(link().properties);
    expect(isDeepFrozen(served)).toBe(true);
    // The accepted answer itself is left as declared.
    expect(accepted[1].linkContributions?.[0].guide).toEqual(link().guide);
  });

  it('serves nothing for answers without link contributions', () => {
    expect(linkFieldContributions(run(['mod-a', valid()]).accepted)).toEqual([]);
  });
});

/** A data contribution whose fields the holding views show: an enum and a bounded integer. */
function holding(prefix = 'example', names: string[] = ['period', 'until']): any {
  const k = (name: string) => `dtx_${prefix}_${name}`;
  const schemas: Record<string, object> = {
    period: { type: 'string', title: 'Kept secret for', oneOf: [{ const: 'short', title: 'Up to a year' }, { const: 'long', title: 'Over a year' }] },
    until: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 },
  };
  const properties = Object.fromEntries(names.map((name) => [k(name), schemas[name] ?? { type: 'number', title: `Field ${name}`, minimum: 0, maximum: 1 }]));
  return {
    classTypes: ['data'],
    holdingFields: true,
    properties,
    category: {
      type: 'Category',
      label: 'Example holding',
      elements: [{ type: 'VerticalLayout', elements: names.map((name) => ({ type: 'Control', scope: `#/properties/${k(name)}` })) }],
    },
  };
}

const withHolding = (...contributions: any[]) => ({
  prefix: 'example',
  contributions: contributions.length > 0 ? contributions : [holding()],
  linkContributions: [link()],
});

/** The reason an answer is rejected with, or null when it is accepted. */
const reason = (answer: any): string | null => run(['mod-a', answer]).rejected[0]?.reason ?? null;

describe('validateContributions: holding fields', () => {
  it('accepts a data contribution that shows its enum and bounded integer fields, beside a link contribution', () => {
    expect(reason(withHolding())).toBeNull();
  });

  it('leaves a contribution without holdingFields as it was', () => {
    const { holdingFields: _unused, ...plain } = holding();
    expect(reason(withHolding(plain))).toBeNull();
  });

  it('rejects holdingFields that is not true', () => {
    for (const value of [false, 'yes', 1, null]) {
      expect(reason(withHolding({ ...holding(), holdingFields: value }))).toMatch(/holdingFields must be true/);
    }
  });

  it('rejects holdingFields on a contribution for no data class', () => {
    expect(reason(withHolding({ ...holding(), classTypes: ['dataFlow'] }))).toMatch(/holdingFields needs the data class type/);
  });

  it('rejects a field the holding views cannot draw: text, a switch, a number with no bound or one bound', () => {
    const k = (name: string) => `dtx_example_${name}`;
    const undrawable: Record<string, object> = {
      text: { type: 'string', title: 'Note', maxLength: 50 },
      switch: { type: 'boolean', title: 'Checked' },
      unbounded: { type: 'integer', title: 'Count' },
      half: { type: 'number', title: 'Share', minimum: 0 },
    };
    for (const [name, schema] of Object.entries(undrawable)) {
      const c = holding('example', ['period']);
      c.properties[k(name)] = schema;
      c.category.elements[0].elements.push({ type: 'Control', scope: `#/properties/${k(name)}` });
      expect(reason(withHolding(c))).toMatch(/cannot be shown in the holding views/);
    }
  });

  it('rejects a field whose title or option title cannot be shown', () => {
    const c = holding('example', ['period']);
    c.properties.dtx_example_period = { ...c.properties.dtx_example_period, title: '' };
    expect(reason(withHolding(c))).toMatch(/cannot be shown in the holding views/);
    const d = holding('example', ['period']);
    d.properties.dtx_example_period = { type: 'string', title: 'Period', oneOf: [{ const: 'a', title: '' }] };
    expect(reason(withHolding(d))).toMatch(/cannot be shown in the holding views/);
  });

  it('rejects holding fields in an answer with no link contribution', () => {
    expect(reason({ prefix: 'example', contributions: [holding()] })).toMatch(/holdingFields needs a link contribution/);
  });

  it('rejects more than 4 shown fields in one answer, counted over its contributions', () => {
    expect(reason(withHolding(holding('example', ['a', 'b']), holding('example', ['c', 'd'])))).toBeNull();
    expect(reason(withHolding(holding('example', ['a', 'b', 'c']), holding('example', ['d', 'e'])))).toMatch(/at most 4 holding fields/);
  });

  it('rejects a category label that cannot be shown beside the fields', () => {
    const c = holding();
    c.category.label = 'x'.repeat(49);
    expect(reason(withHolding(c))).toMatch(/holding fields' category label/);
  });
});

describe('linkItemFieldContributions', () => {
  it('serves each shown field in prefix and declaration order, with its schema and category label, deeply frozen', () => {
    const { accepted } = run(['mod-a', { ...withHolding(holding('other')), prefix: 'other', linkContributions: [link('other')] }], ['mod-b', withHolding()]);
    const served = linkItemFieldContributions(accepted);
    expect(served.map((f) => f.key)).toEqual(['dtx_example_period', 'dtx_example_until', 'dtx_other_period', 'dtx_other_until']);
    expect(served[1]).toEqual({ prefix: 'example', key: 'dtx_example_until', schema: holding().properties.dtx_example_until, label: 'Example holding' });
    expect(isDeepFrozen(served)).toBe(true);
  });

  it('serves nothing for answers without holding fields', () => {
    expect(linkItemFieldContributions(run(['mod-a', { ...valid(), linkContributions: [link()] }]).accepted)).toEqual([]);
  });
});

/** A link-only answer whose one link contribution declares `keys` keys: one enumeration column and the rest booleans. */
function keyed(prefix: string, keys: number): any {
  const k = (name: string) => `dtx_${prefix}_${name}`;
  const properties: Record<string, object> = {
    [k('level')]: { type: 'string', title: 'Level', oneOf: [{ const: 'low', title: 'Low' }, { const: 'high', title: 'High' }] },
  };
  for (let i = 1; i < keys; i++) properties[k(`flag${i}`)] = { type: 'boolean', title: `Flag ${i}` };
  return linkOnly(prefix, {
    target: 'dataItemHolder',
    label: 'Keyed',
    properties,
    columns: [k('level')],
    shortLabels: { [k('level')]: { low: 'Low', high: 'High' } },
    gapHolderTypes: ['STORE'],
    weakestFirst: { [k('level')]: ['low', 'high'] },
  });
}

// A save sends a link's keys in one entry, at most 32 of them: every link key the loaded modules declare together
// fits one entry, so neither a save nor an import of every field can be refused for its key count.
describe('validateContributions: the link keys of all modules together', () => {
  it('rejects the answer, in prefix order, that would take the loaded modules past 32 link keys', () => {
    const out = run(['mod-b', keyed('beta', 20)], ['mod-a', keyed('alpha', 20)]);
    expect(out.accepted.map(a => a.prefix)).toEqual(['alpha']);
    expect(out.rejected).toEqual([
      { moduleName: 'mod-b', prefix: 'beta', reason: 'its link fields would take the loaded modules past 32 link keys' },
    ]);
  });

  it('rejects one answer that alone declares more than 32 link keys', () => {
    const out = run(['mod-a', keyed('alpha', 33)]);
    expect(out.accepted).toEqual([]);
    expect(out.rejected[0]).toMatchObject({ moduleName: 'mod-a', prefix: 'alpha' });
  });

  it('rejects 33 link keys in all, across two answers', () => {
    const out = run(['mod-a', keyed('alpha', 17)], ['mod-b', keyed('beta', 16)]);
    expect(out.accepted.map(a => a.prefix)).toEqual(['alpha']);
    expect(out.rejected[0]).toMatchObject({ moduleName: 'mod-b', prefix: 'beta' });
  });

  it('accepts 32 link keys in all', () => {
    const out = run(['mod-a', keyed('alpha', 16)], ['mod-b', keyed('beta', 16)]);
    expect(out.rejected).toEqual([]);
    expect(out.accepted.map(a => a.prefix)).toEqual(['alpha', 'beta']);
  });
});

describe('validateContributions: a key without the module\'s prefix', () => {
  // Each answer is otherwise valid, with the key renamed everywhere it is named (control scopes included), so the key's
  // shape is the only thing refused.
  const renamed = (answer: unknown, from: string, to: string): any => JSON.parse(JSON.stringify(answer).split(from).join(to));

  it('is refused as a class field', () => {
    const out = run(['mod-a', renamed(valid(), 'dtx_example_kex', 'plain_level')]);
    expect(out.accepted).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/^contribution 0: invalid key /);
    expect(out.rejected[0].reason).toContain('plain_level');
  });

  it('is refused as a link field', () => {
    const out = run(['mod-a', renamed(linkOnly(), LEVEL, 'plain_level')]);
    expect(out.accepted).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/^link contribution 0: invalid key /);
    expect(out.rejected[0].reason).toContain('plain_level');
  });
});
