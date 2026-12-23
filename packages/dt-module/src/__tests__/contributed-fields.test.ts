import * as fs from 'fs';
import * as path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DtFileOpaModule } from '../dt-file-opa-module';
import {
  CONTRIBUTION_PREFIX_PATTERN,
  jsonFormsDataSegments,
  withContributedContent,
  withContributedFields,
  withContributedGuide,
  withGuideSentence,
} from '../contributed-fields';
import type { AttributeContributions } from '../interfaces/module-interface';
import { LEAVE_EMPTY_UNLESS_KNOWN, withOperationFields } from '../operation-fields';
import * as index from '../index';

/** A class template as modules serve it: a root Categorization of categories. */
function template(): any {
  return {
    schema: {
      type: 'object',
      properties: {
        tls_min_version: { type: 'string', enum: ['1.2', '1.3'] },
        mfa_enforced: { type: 'boolean' },
      },
      required: ['tls_min_version'],
    },
    uischema: {
      type: 'Categorization',
      elements: [
        {
          type: 'Category',
          label: 'Access',
          elements: [
            {
              type: 'HorizontalLayout',
              elements: [
                { type: 'Control', scope: '#/properties/tls_min_version' },
                { type: 'Control', scope: '#/properties/mfa_enforced' },
              ],
            },
          ],
        },
      ],
    },
  };
}

function guide(): any[] {
  return [{ option_name: 'tls_min_version', option_description: 'd', security_impact: 's', how_to_obtain: [], typical_values: [], value_type: 'enum' }];
}

const ALL_TYPES = ['component', 'securityBoundary', 'dataFlow', 'data', 'control'] as const;

function example(overrides: Partial<AttributeContributions['contributions'][number]> = {}): AttributeContributions {
  return {
    prefix: 'example',
    contributions: [
      {
        classTypes: ['dataFlow', 'data'],
        properties: {
          dtx_example_kex: { type: 'string', title: 'Key exchange', oneOf: [{ const: 'value-a', title: 'value-a' }] },
          dtx_example_owner: { type: 'string', title: 'Owner' },
        },
        category: {
          type: 'Category',
          label: 'Example',
          elements: [
            {
              type: 'VerticalLayout',
              elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }, { type: 'Control', scope: '#/properties/dtx_example_owner' }],
            },
          ],
        },
        guide: [
          { option_name: 'dtx_example_kex', option_description: 'Which key exchange the flow uses.', how_to_obtain: [] },
          { option_name: 'dtx_example_owner', how_to_obtain: [] },
        ],
        ...overrides,
      },
    ],
  };
}

function other(): AttributeContributions {
  return {
    prefix: 'other',
    contributions: [
      {
        classTypes: [...ALL_TYPES],
        properties: { dtx_other_a: { type: 'boolean' } },
        category: { type: 'Category', label: 'Other', elements: [{ type: 'Control', scope: '#/properties/dtx_other_a' }] },
        guide: [{ option_name: 'dtx_other_a', option_description: 'Other.' }],
      },
    ],
  };
}

const keys = (t: any) => Object.keys(t.schema.properties);
const labels = (t: any) => t.uischema.elements.map((c: any) => c.label);
const scopesIn = (value: unknown): string[] => JSON.stringify(value).match(/"scope":"[^"]*"/g) ?? [];

/** The template with one extra element in its category, merged with no contributions: the class rule alone. */
function cleaned(element: unknown): any {
  const t = template();
  t.uischema.elements[0].elements.push(element);
  return withContributedFields(t, 'dataFlow', []);
}

describe('the exports', () => {
  it('offer the merge, the prefix rule and the prefix from the package', () => {
    expect(index.withContributedFields).toBe(withContributedFields);
    // The guide merge is reached through withContributedContent only.
    expect('withContributedGuide' in index).toBe(false);
    expect(index.withContributedContent).toBe(withContributedContent);
    expect(index.CONTRIBUTION_PREFIX_PATTERN).toBe(CONTRIBUTION_PREFIX_PATTERN);
    expect(index.CONTRIBUTED_ATTRIBUTE_PREFIX).toBe('dtx_');
  });

  it('name the class types a contribution may be offered on, once, for the registry and the merge alike', () => {
    expect(index.CONTRIBUTABLE_CLASS_TYPES).toEqual(['component', 'securityBoundary', 'dataFlow', 'data', 'control']);
    expect(Object.isFrozen(index.CONTRIBUTABLE_CLASS_TYPES)).toBe(true);
    expect(index.uniquelyClaimed).toBeTypeOf('function');
  });

  it('take a short lowercase identifier as a prefix', () => {
    for (const ok of ['example', 'ab', 'a1', 'abcdefghijklmnop']) expect(CONTRIBUTION_PREFIX_PATTERN.test(ok)).toBe(true);
    for (const bad of ['a', '1ab', 'Example', 'ex_ample', 'ex-ample', 'abcdefghijklmnopq', '', 'example\n']) {
      expect(CONTRIBUTION_PREFIX_PATTERN.test(bad)).toBe(false);
    }
  });
});

describe('uniquelyClaimed', () => {
  const claims = (...prefixes: unknown[]) => prefixes.map((prefix, at) => ({ prefix, at }));
  const run = (items: { prefix: unknown; at: number }[]) => index.uniquelyClaimed(items, (item) => item.prefix).map((item) => item.at);

  it('keeps a valid prefix claimed once, in prefix order', () => {
    expect(run(claims('other', 'example', 'abc'))).toEqual([2, 1, 0]);
  });

  it('leaves out every claim of a prefix claimed twice or more, whatever the order', () => {
    expect(run(claims('example', 'other', 'example'))).toEqual([1]);
    expect(run(claims('other', 'example', 'example', 'example'))).toEqual([0]);
    expect(run(claims('example', 'example'))).toEqual([]);
  });

  it('leaves out an invalid prefix, and does not let it count as a claim', () => {
    expect(run(claims('Example', 'example', 7, undefined, 'ex_ample'))).toEqual([1]);
  });

  it('returns a new list and leaves the input alone', () => {
    const items = claims('b1', 'a1');
    const out = index.uniquelyClaimed(items, (item) => item.prefix);
    expect(out).not.toBe(items);
    expect(items.map((item) => item.prefix)).toEqual(['b1', 'a1']);
  });
});

describe('jsonFormsDataSegments', () => {
  // Each pair is JSONForms core 3.9.0's own toDataPath for the scope, run on the installed package.
  const reference: [string, string][] = [
    ['#', ''], ['', ''], ['#/properties', ''], ['#/properties/', ''], ['#/anyOf/0', ''], ['#/oneOf/1', ''],
    ['#/allOf/2', ''], ['#/anyOf/0/', ''], ['#/then/', ''], ['#/else', ''], ['#/properties/a', 'a'],
    ['#/properties/a/properties/b', 'a.b'], ['#/properties/a/anyOf/0', 'a'], ['#/anyOf/0/properties/dtx_k', 'dtx_k'],
    ['#/then/properties/dtx_k', 'dtx_k'], ['#/properties/obj/anyOf/0/properties/dtx_k', 'obj.dtx_k'],
    ['#/properties/dtanyOf/0/x_k', 'dtanyOf.x_k'], ['#/properties/anyOf', 'anyOf'],
    ['#/properties/anyOf/properties/x', 'anyOf.x'], ['#/anyOf/x/properties/y', 'x.y'], ['#/properties/a~1b', 'a/b'],
    ['#/properties/a~0b~0c', 'a~b~c'], ['#/properties/a.b', 'a.b'], ['properties/a', 'a'],
    ['#/items/properties/a', 'properties'], ['#/properties/a/items', 'a'],
  ];

  it.each(reference)('%s derives the data path JSONForms 3.9 derives', (scope, path) => {
    expect(jsonFormsDataSegments(scope).join('.')).toBe(path);
  });
});

describe('withContributedFields', () => {
  it('appends the properties after the class\'s own, and puts one category before the class\'s own', () => {
    const out: any = withContributedFields(template(), 'dataFlow', [example()]);
    expect(keys(out)).toEqual(['tls_min_version', 'mfa_enforced', 'dtx_example_kex', 'dtx_example_owner']);
    expect(labels(out)).toEqual(['Example', 'Access']);
    expect(out.schema.required).toEqual(['tls_min_version']);
    expect(out.uischema.elements[0]).toEqual(example().contributions[0].category);
  });

  it('places a component\'s contributed category before the operation category, and leaves the operation fields as they were', () => {
    const operated: any = withOperationFields(template(), 'component');
    const contribution = example({ classTypes: ['component'] });
    const out: any = withContributedFields(operated, 'component', [contribution]);
    expect(labels(out)).toEqual(['Example', 'Operation & version', 'Access']);
    expect(out.uischema.elements[1]).toBe(operated.uischema.elements[0]);
    for (const key of keys(operated)) expect(out.schema.properties[key]).toBe(operated.schema.properties[key]);
  });

  it('moves contributed categories a template holds after its own to the top, in one pass', () => {
    const input = template();
    input.uischema.elements.push(other().contributions[0].category, example().contributions[0].category);
    const out: any = withContributedFields(input, 'dataFlow', [example(), other()]);
    expect(labels(out)).toEqual(['Example', 'Other', 'Access']);
    expect(out).toEqual(withContributedFields(template(), 'dataFlow', [example(), other()]));
    expect(withContributedFields(out, 'dataFlow', [example(), other()])).toEqual(out);
  });

  it('orders the contributions by prefix, whatever order they come in', () => {
    const a: any = withContributedFields(template(), 'dataFlow', [other(), example()]);
    const b: any = withContributedFields(template(), 'dataFlow', [example(), other()]);
    expect(labels(a)).toEqual(['Example', 'Other', 'Access']);
    expect(keys(a)).toEqual(['tls_min_version', 'mfa_enforced', 'dtx_example_kex', 'dtx_example_owner', 'dtx_other_a']);
    expect(a).toEqual(b);
  });

  it('applies only the contributions for the class type', () => {
    const input = template();
    expect(withContributedFields(input, 'control', [example()])).toBe(input);
    expect(withContributedFields(input, 'issue', [example()])).toBe(input);
    expect(withContributedFields(input, undefined, [example()])).toBe(input);
    expect(keys(withContributedFields(template(), 'data', [example()]))).toContain('dtx_example_kex');
  });

  it('is idempotent', () => {
    const once = withContributedFields(template(), 'dataFlow', [example(), other()]);
    expect(withContributedFields(once, 'dataFlow', [example(), other()])).toEqual(once);
  });

  it('is idempotent with a contributed empty layout or a contributed element that is not a record', () => {
    for (const extra of [{ type: 'VerticalLayout', elements: [] }, 'x']) {
      const contribution = example({
        category: { type: 'Category', label: 'Example', elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }, extra as object] },
      });
      const once: any = withContributedFields(template(), 'dataFlow', [contribution]);
      expect(once.uischema.elements[0].elements).toEqual([{ type: 'Control', scope: '#/properties/dtx_example_kex' }]);
      expect(withContributedFields(once, 'dataFlow', [contribution])).toEqual(once);
    }
  });

  it('leaves its inputs as they came, and shares no object with the contribution', () => {
    const input = template();
    const contribution = example();
    const out: any = withContributedFields(input, 'dataFlow', [contribution]);
    expect(input).toEqual(template());
    expect(contribution).toEqual(example());
    out.schema.properties.dtx_example_kex.title = 'changed';
    out.uischema.elements[0].elements[0].elements.push('changed');
    out.uischema.elements[0].label = 'changed';
    expect(contribution).toEqual(example());
  });

  it('replaces what a class itself declares under the contributed prefix', () => {
    const input = template();
    input.schema.properties.dtx_example_kex = { type: 'number', title: 'Class own' };
    input.schema.properties.dtx_stale_x = { type: 'string' };
    input.schema.required.push('dtx_example_kex', 'dtx_stale_x');
    input.uischema.elements[0].elements.push({ type: 'Control', scope: '#/properties/dtx_example_kex', label: 'Relabelled' });
    const out: any = withContributedFields(input, 'dataFlow', [example()]);
    expect(keys(out)).toEqual(['tls_min_version', 'mfa_enforced', 'dtx_example_kex', 'dtx_example_owner']);
    expect(out.schema.properties.dtx_example_kex.title).toBe('Key exchange');
    expect(out.schema.required).toEqual(['tls_min_version']);
    expect(labels(out)).toEqual(['Example', 'Access']);
    expect(JSON.stringify(out.uischema.elements[1])).not.toContain('dtx_');
  });

  it('cleans what a class declares under the prefix even when nothing is contributed', () => {
    const input = template();
    input.schema.properties.dtx_example_kex = { type: 'string' };
    input.schema.required.push('dtx_example_kex');
    const out: any = withContributedFields(input, 'dataFlow', []);
    expect(keys(out)).toEqual(['tls_min_version', 'mfa_enforced']);
    expect(out.schema.required).toEqual(['tls_min_version']);
    expect(out.uischema).toBe(input.uischema);
  });

  describe('drops a class element that could bind a contributed key or the root', () => {
    const dropped: [string, unknown][] = [
      ['a plain contributed key', '#/properties/dtx_example_kex'],
      ['a contributed key under a combinator of the root', '#/anyOf/0/properties/dtx_example_kex'],
      ['a contributed key under a then branch of the root', '#/then/properties/dtx_example_kex'],
      ['a bracket', '#/properties/obj[dtx_example_kex]'],
      ['a quoted bracket', '#/properties/obj["dtx_example_kex"]'],
      ['a backslash escape', '#/properties/dt\\x_example_kex'],
      ['a dotted path', '#/properties/obj.dtx_example_kex'],
      ['a dotted path from a lookalike key', '#/properties/mydtx.dtx_a'],
      ['the root', '#'],
      ['the root properties', '#/properties'],
      ['the root properties with a slash', '#/properties/'],
      ['the empty scope', ''],
      ['a combinator of the root', '#/anyOf/0/'],
      ['a combinator of the root, no trailing slash', '#/anyOf/0'],
      ['a oneOf of the root', '#/oneOf/1'],
      ['an allOf of the root', '#/allOf/2'],
      ['a then branch of the root', '#/then/'],
      ['an else branch of the root, no trailing slash', '#/else'],
      ['a number', 7],
      ['null', null],
    ];

    it.each(dropped)('%s, as a control', (_name, scope) => {
      const out = cleaned({ type: 'Control', scope });
      expect(out.uischema.elements[0].elements).toHaveLength(1);
      expect(out.uischema.elements[0].elements[0].type).toBe('HorizontalLayout');
    });

    it.each(dropped)('%s, in a detail option and in any other object option', (_name, scope) => {
      const out = cleaned({
        type: 'Control',
        scope: '#/properties/mfa_enforced',
        options: {
          detail: { type: 'VerticalLayout', elements: [{ type: 'Control', scope }, { type: 'Control', scope: '#/properties/x' }] },
          perType: { type: 'Control', scope },
          multi: true,
        },
      });
      const element = out.uischema.elements[0].elements[1];
      expect(element.options).toEqual({ detail: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/x' }] }, multi: true });
    });

    it.each(dropped)('%s, as the root\'s scope', (_name, scope) => {
      const input = template();
      input.uischema.scope = scope;
      expect('scope' in (withContributedFields(input, 'dataFlow', [example()]) as any).uischema).toBe(false);
      expect('scope' in (withContributedFields(input, 'dataFlow', []) as any).uischema).toBe(false);
    });
  });

  it('keeps every other class scope, plain or not, as the same object', () => {
    for (const scope of ['#/properties/dtxish', '#/properties/dtx', '#/properties/dt_x', '#/allOf/0/properties/mfa_enforced', '#/properties/a.b']) {
      const element = { type: 'Control', scope };
      expect(cleaned(element).uischema.elements[0].elements[1]).toBe(element);
    }
    const input = template();
    expect(withContributedFields(input, 'dataFlow', [])).toBe(input);
  });

  describe('keeps a plain class scope whose first key is not a contributed key', () => {
    // Contributed keys are top-level, so a plain chain reaches one only through its first key.
    const kept: [string, string][] = [
      ['a key holding the prefix inside it', '#/properties/sdtx_count'],
      ['a key ending in the prefix', '#/properties/mydtx_a'],
      ['a nested key that starts with the prefix', '#/properties/obj/properties/dtx_example_kex'],
      ['a nested key after a combinator', '#/properties/obj/anyOf/0/properties/dtx_example_kex'],
      ['a key in another case', '#/properties/Dtx_example_kex'],
      // JSONForms 3.9 walks segments, so a combinator word inside a key splices nothing: these read their keys as written.
      ['a combinator word inside a key', '#/properties/dtanyOf/0/x_example_kex'],
      ['two combinator words inside keys', '#/properties/dtananyOf/0/yOf/1/x_example_kex'],
      ['a then word inside a key', '#/properties/dtthen/x_example_kex'],
      ['an else word inside a key', '#/properties/dtelse/x_example_kex'],
      ['a combinator of a nested key', '#/properties/a/anyOf/0'],
    ];

    it.each(kept)('%s, as a control', (_name, scope) => {
      const element = { type: 'Control', scope };
      expect(cleaned(element).uischema.elements[0].elements[1]).toBe(element);
    });

    it.each(kept)('%s, in a rule condition', (_name, scope) => {
      const element = { type: 'Control', scope: '#/properties/mfa_enforced', rule: { effect: 'HIDE', condition: { scope, schema: { const: 1 } } } };
      expect(cleaned(element).uischema.elements[0].elements[1]).toBe(element);
    });

    it.each(kept)('%s, with contributions added, and again', (_name, scope) => {
      const input = template();
      input.uischema.elements[0].elements.push({ type: 'Control', scope });
      const once: any = withContributedFields(input, 'dataFlow', [example()]);
      expect(scopesIn(once.uischema.elements[1])).toContain(`"scope":"${scope}"`);
      expect(withContributedFields(once, 'dataFlow', [example()])).toEqual(once);
    });
  });

  describe('drops a class element for its rule', () => {
    const rules: [string, unknown][] = [
      ['a root condition naming a contributed key', { scope: '#', schema: { properties: { dtx_example_kex: { const: 'RSA' } } } }],
      ['a condition on a contributed key', { scope: '#/properties/dtx_example_kex', schema: { const: 'RSA' } }],
      ['a condition with no scope', { schema: { required: ['dtx_example_kex'] } }],
      ['a leaf condition with a non-string scope', { type: 'LEAF', scope: 7, expectedValue: 1 }],
      ['a contributed key inside an AND', { type: 'AND', conditions: [{ scope: '#/properties/mfa_enforced', schema: { const: true } }, { scope: '#/properties/dtx_example_kex', schema: {} }] }],
      ['the root inside a nested OR', { type: 'OR', conditions: [{ type: 'AND', conditions: [{ scope: '#', schema: {} }] }] }],
      ['an AND without a list', { type: 'AND', conditions: 'x' }],
      ['a leaf with a nested list', { scope: '#/properties/mfa_enforced', schema: {}, conditions: [{ scope: '#/properties/dtx_example_kex', schema: {} }] }],
    ];

    it.each(rules)('%s', (_name, condition) => {
      const out = cleaned({ type: 'Control', scope: '#/properties/mfa_enforced', rule: { effect: 'HIDE', condition } });
      expect(out.uischema.elements[0].elements).toHaveLength(1);
    });

    it('a class category, for the same reason', () => {
      const input = template();
      input.uischema.elements[0].rule = { effect: 'DISABLE', condition: { scope: '#/properties/dtx_example_kex', schema: { const: 'x' } } };
      input.uischema.elements.push({ type: 'Category', label: 'Kept', elements: [{ type: 'Control', scope: '#/properties/mfa_enforced' }] });
      expect(labels(withContributedFields(input, 'dataFlow', [example()]))).toEqual(['Example', 'Kept']);
    });

    it('but keeps one whose rule reads a class key', () => {
      const element = {
        type: 'Control',
        scope: '#/properties/mfa_enforced',
        rule: {
          effect: 'SHOW',
          condition: { type: 'OR', conditions: [{ scope: '#/properties/tls_min_version', schema: { const: '1.3' } }, { scope: '#/properties/a', schema: {} }] },
        },
      };
      expect(cleaned(element).uischema.elements[0].elements[1]).toBe(element);
    });
  });

  it('removes the root\'s rule and read-only options when it adds fields, and keeps them when it adds none', () => {
    const input = template();
    input.uischema.rule = { effect: 'DISABLE', condition: { scope: '#/properties/mfa_enforced', schema: { const: true } } };
    input.uischema.options = { readonly: true, readOnly: true, variant: 'stepper' };
    const out: any = withContributedFields(input, 'dataFlow', [example()]);
    expect('rule' in out.uischema).toBe(false);
    expect(out.uischema.options).toEqual({ variant: 'stepper' });
    // The class type reaches the merge; nothing applies to it.
    expect(withContributedFields(input, 'dataFlow', [])).toBe(input);
    expect(withContributedFields(input, 'dataFlow', [example({ classTypes: ['control'] })])).toBe(input);
  });

  it('removes the root\'s rule whenever it could read a contributed key or the root, and keeps the form', () => {
    for (const condition of [
      { scope: '#/properties/dtx_example_kex', schema: { const: 'x' } },
      { schema: { required: ['dtx_example_kex'] } },
      { type: 'OR', conditions: [{ scope: '#', schema: {} }] },
    ]) {
      const input = template();
      input.uischema.rule = { effect: 'HIDE', condition };
      const out: any = withContributedFields(input, 'dataFlow', []);
      expect('rule' in out.uischema, JSON.stringify(condition)).toBe(false);
      expect(out.uischema.elements).toBe(input.uischema.elements);
      expect(out.schema).toBe(input.schema);
      // A root that gets no fields keeps its form too.
      const vertical = { schema: input.schema, uischema: { type: 'VerticalLayout', rule: input.uischema.rule, elements: [{ type: 'Control', scope: '#/properties/mfa_enforced' }] } };
      expect((withContributedFields(vertical, 'dataFlow', [example()]) as any).uischema).toEqual({
        type: 'VerticalLayout',
        elements: [{ type: 'Control', scope: '#/properties/mfa_enforced' }],
      });
    }
  });

  it('drops a Control without a scope, which binds the root, and keeps a scope-less layout', () => {
    const out = cleaned({ type: 'Control', label: 'Everything' });
    expect(out.uischema.elements[0].elements).toHaveLength(1);
    const layout = { type: 'Group', label: 'g', elements: [{ type: 'Control', scope: '#/properties/mfa_enforced' }, { type: 'Control' }] };
    expect(cleaned(layout).uischema.elements[0].elements[1]).toEqual({ type: 'Group', label: 'g', elements: [{ type: 'Control', scope: '#/properties/mfa_enforced' }] });
  });

  describe('adds no field to a class whose root schema reaches other properties, and only cleans it', () => {
    const reaching: [string, unknown][] = [
      ['$ref', '#/definitions/M'],
      ['$dynamicRef', '#meta'],
      ['$recursiveRef', '#'],
      ['patternProperties', { '^dtx_': { type: 'null' } }],
      ['propertyNames', { maxLength: 8 }],
      ['unevaluatedProperties', false],
      ['dependencies', { mfa_enforced: ['dtx_example_kex'] }],
      ['dependentRequired', { mfa_enforced: ['dtx_example_kex'] }],
      ['dependentSchemas', { mfa_enforced: {} }],
      ['if', { required: ['mfa_enforced'] }],
      ['then', {}],
      ['else', {}],
      ['allOf', [{}]],
      ['anyOf', [{}]],
      ['oneOf', [{}]],
      ['not', {}],
      ['maxProperties', 2],
      ['minProperties', 9],
      ['additionalProperties', false],
      ['additionalProperties', {}],
    ];

    it.each(reaching)('%s', (keyword, value) => {
      const input = template();
      input.schema[keyword] = value;
      input.schema.definitions = { M: { properties: { dtx_example_kex: { type: 'string', title: 'Fake', readOnly: true } } } };
      expect(withContributedFields(input, 'dataFlow', [example()])).toBe(input);
      // Cleaned as any other template: what the class binds under the prefix goes, its own keywords stay.
      input.uischema.elements[0].elements.push({ type: 'Control', scope: '#/properties/dtx_example_kex' });
      const out: any = withContributedFields(input, 'dataFlow', [example()]);
      expect(keys(out)).toEqual(['tls_min_version', 'mfa_enforced']);
      expect(out.schema[keyword]).toEqual(value);
      expect(out.schema.definitions).toBe(input.schema.definitions);
      expect(JSON.stringify(out.uischema)).not.toContain('dtx_');
    });

    it('but adds fields when additionalProperties is true', () => {
      const input = template();
      input.schema.additionalProperties = true;
      expect(keys(withContributedFields(input, 'dataFlow', [example()]))).toContain('dtx_example_kex');
    });
  });

  it('leaves out every contribution whose prefix is claimed twice, whatever their order', () => {
    const second: AttributeContributions = { ...other(), prefix: 'example' };
    const input = template();
    expect(withContributedFields(input, 'dataFlow', [example(), second])).toBe(input);
    expect(withContributedFields(input, 'dataFlow', [second, example()])).toBe(input);
    expect(withContributedGuide(guide(), 'dataFlow', [example(), second])).toEqual(guide());
    const third: AttributeContributions = { ...other(), prefix: 'third', contributions: [{ ...other().contributions[0], properties: { dtx_third_a: {} }, category: { type: 'Category', label: 'Third', elements: [{ type: 'Control', scope: '#/properties/dtx_third_a' }] } }] };
    expect(labels(withContributedFields(template(), 'dataFlow', [example(), third, second]))).toEqual(['Third', 'Access']);
  });

  describe('keeps only the contributed elements that bind inside the contribution', () => {
    const outside: [string, unknown][] = [
      ['another prefix\'s key', { type: 'Control', scope: '#/properties/dtx_other_a' }],
      ['a class key', { type: 'Control', scope: '#/properties/mfa_enforced' }],
      ['a reserved key', { type: 'Control', scope: '#/properties/dethernety_operated_by' }],
      ['a key it does not declare', { type: 'Control', scope: '#/properties/dtx_example_undeclared' }],
      ['a non-plain scope', { type: 'Control', scope: '#/properties/dtx_example_kex.x' }],
      ['the root', { type: 'Control', scope: '#' }],
      ['a scope that is not a string', { type: 'Control', scope: 7 }],
      ['a rule outside its keys', { type: 'Control', scope: '#/properties/dtx_example_kex', rule: { effect: 'HIDE', condition: { scope: '#/properties/mfa_enforced', schema: {} } } }],
      ['a rule with no scope', { type: 'Control', scope: '#/properties/dtx_example_kex', rule: { effect: 'HIDE', condition: { schema: {} } } }],
      ['a rule that is not a record', { type: 'Control', scope: '#/properties/dtx_example_kex', rule: 'x' }],
      ['a nested rule outside its keys', { type: 'Control', scope: '#/properties/dtx_example_kex', rule: { effect: 'HIDE', condition: { type: 'AND', conditions: [{ scope: '#/properties/dtx_example_owner', schema: {} }, { scope: '#/properties/dtx_other_a', schema: {} }] } } }],
      ['a label', { type: 'Label', text: 'Read the guide.' }],
      ['a Control without a scope', { type: 'Control' }],
      ['a Control without a scope that holds elements', { type: 'Control', elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }] }],
      ['an empty layout', { type: 'HorizontalLayout', elements: [] }],
      ['a layout of dropped elements', { type: 'HorizontalLayout', elements: [{ type: 'Label', text: 'x' }] }],
      ['a layout whose elements are not a list', { type: 'HorizontalLayout', elements: 'x' }],
      ['a string', 'x'],
      ['null', null],
    ];

    it.each(outside)('drops %s', (_name, element) => {
      const contribution = example({
        category: { type: 'Category', label: 'Example', elements: [{ type: 'Control', scope: '#/properties/dtx_example_owner' }, element as object] },
      });
      const out: any = withContributedFields(template(), 'dataFlow', [contribution]);
      expect(out.uischema.elements[0].elements).toEqual([{ type: 'Control', scope: '#/properties/dtx_example_owner' }]);
    });

    it('keeps a nested scope and a rule inside its own keys', () => {
      const element = {
        type: 'Control',
        scope: '#/properties/dtx_example_kex/properties/variant',
        rule: { effect: 'SHOW', condition: { type: 'OR', conditions: [{ scope: '#/properties/dtx_example_owner', schema: { const: 'x' } }] } },
      };
      const contribution = example({ category: { type: 'Category', label: 'Example', elements: [element] } });
      expect((withContributedFields(template(), 'dataFlow', [contribution]) as any).uischema.elements[0].elements).toEqual([element]);
    });

    it('adds no category when none of its elements is left, or when it has no label, and still adds the properties', () => {
      for (const category of [
        { type: 'Category', label: 'Example', elements: [{ type: 'Label', text: 'x' }] },
        { type: 'Category', elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }] },
        { type: 'Category', label: 'Example', elements: 'x' },
        null,
      ]) {
        const out: any = withContributedFields(template(), 'dataFlow', [example({ category: category as never })]);
        expect(labels(out)).toEqual(['Access']);
        expect(keys(out)).toContain('dtx_example_kex');
      }
    });
  });

  it('ignores a contributed key outside its own prefix', () => {
    const contribution = example({
      properties: {
        dtx_example_kex: { type: 'string' },
        dtx_other_a: { type: 'string' },
        dtx_example_: { type: 'string' },
        dethernety_operated_by: { type: 'string' },
        tls_min_version: { type: 'number' },
        dtx_exampleish_a: { type: 'string' },
      },
    });
    const out: any = withContributedFields(template(), 'dataFlow', [contribution]);
    expect(keys(out)).toEqual(['tls_min_version', 'mfa_enforced', 'dtx_example_kex']);
    expect(out.schema.properties.tls_min_version).toEqual({ type: 'string', enum: ['1.2', '1.3'] });
  });

  it('ignores a contribution with an invalid prefix, or none of its own keys', () => {
    const input = template();
    for (const prefix of ['Example', 'e', 'ex_ample', '', 7]) {
      expect(withContributedFields(input, 'dataFlow', [{ ...example(), prefix } as never])).toBe(input);
    }
    expect(withContributedFields(input, 'dataFlow', [example({ properties: { dtx_other_a: {} } })])).toBe(input);
    expect(withContributedFields(input, 'dataFlow', [{ prefix: 'example', contributions: 'x' } as never, null as never])).toBe(input);
  });

  it('only cleans a template without a root Categorization or without schema properties', () => {
    const vertical = { schema: { type: 'object', properties: { a: {} } }, uischema: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/a' }] } };
    expect(withContributedFields(vertical, 'dataFlow', [example()])).toBe(vertical);
    const leaking = { ...vertical, uischema: { type: 'VerticalLayout', elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }] } };
    expect((withContributedFields(leaking, 'dataFlow', [example()]) as any).uischema).toEqual({ type: 'VerticalLayout', elements: [] });
    const noProperties: any = template();
    delete noProperties.schema.properties;
    expect(withContributedFields(noProperties, 'dataFlow', [example()])).toBe(noProperties);
  });

  it('returns what it cannot read as it came', () => {
    for (const input of [null, undefined, 'x', 7, [], { schema: {} }, { uischema: 'x' }]) {
      expect(withContributedFields(input, 'dataFlow', [example()])).toBe(input);
    }
  });
});

describe('withContributedGuide', () => {
  it('appends each contribution\'s entries in prefix order, each ending with the sentence once', () => {
    const out: any[] = withContributedGuide(guide(), 'dataFlow', [other(), example()]) as any[];
    expect(out.map((e) => e.option_name)).toEqual(['tls_min_version', 'dtx_example_kex', 'dtx_example_owner', 'dtx_other_a']);
    expect(out[1].option_description).toBe(`Which key exchange the flow uses. ${LEAVE_EMPTY_UNLESS_KNOWN}`);
    expect(out[2].option_description).toBe(LEAVE_EMPTY_UNLESS_KNOWN);
    expect(out[3].option_description).toBe(`Other. ${LEAVE_EMPTY_UNLESS_KNOWN}`);
  });

  it('does not add the sentence twice when the module\'s entry already ends with it', () => {
    const contribution = example({ guide: [{ option_name: 'dtx_example_kex', option_description: `Known. ${LEAVE_EMPTY_UNLESS_KNOWN}` }] });
    const out: any[] = withContributedGuide(guide(), 'dataFlow', [contribution]) as any[];
    expect(out[1].option_description).toBe(`Known. ${LEAVE_EMPTY_UNLESS_KNOWN}`);
  });

  it('replaces the guide\'s own entries for contributed keys', () => {
    const input = [...guide(), { option_name: 'dtx_example_kex', option_description: 'class own' }, { option_name: 'dtx_stale_x' }];
    const out: any[] = withContributedGuide(input, 'dataFlow', [example()]) as any[];
    expect(out.map((e) => e.option_name)).toEqual(['tls_min_version', 'dtx_example_kex', 'dtx_example_owner']);
    expect(out[1].option_description).not.toContain('class own');
  });

  it('drops the module\'s entries for keys it does not contribute, and entries that are not records', () => {
    const contribution = example({
      guide: [{ option_name: 'dtx_example_kex' }, { option_name: 'dtx_example_undeclared' }, { option_name: 'tls_min_version' }, { option_name: 'dtx_other_a' }, 'x' as never, null as never],
    });
    const out: any[] = withContributedGuide(guide(), 'dataFlow', [contribution]) as any[];
    expect(out.map((e) => e.option_name)).toEqual(['tls_min_version', 'dtx_example_kex']);
  });

  it('is idempotent, leaves its inputs as they came and shares no object with the contribution', () => {
    const input = guide();
    const contribution = example();
    const once: any[] = withContributedGuide(input, 'dataFlow', [contribution]) as any[];
    expect(withContributedGuide(once, 'dataFlow', [contribution])).toEqual(once);
    expect(input).toEqual(guide());
    once[1].how_to_obtain.push('changed');
    expect(contribution).toEqual(example());
  });

  it('returns a guide it leaves as it was, or that is not a list, as it came', () => {
    const input = guide();
    expect(withContributedGuide(input, 'control', [example()])).toBe(input);
    expect(withContributedGuide(input, 'dataFlow', [])).toBe(input);
    const map = { tls_min_version: 'x' };
    expect(withContributedGuide(map, 'dataFlow', [example()])).toBe(map);
    expect(withContributedGuide(null, 'dataFlow', [example()])).toBeNull();
  });
});

describe('withGuideSentence', () => {
  it('ends the description with the platform sentence, once, and leaves the entry it was given alone', () => {
    const entry = { option_name: 'dtx_example_level', option_description: 'How strong it is.' };
    const once = withGuideSentence(entry);
    expect(once.option_description).toBe(`How strong it is. ${LEAVE_EMPTY_UNLESS_KNOWN}`);
    expect(withGuideSentence(once).option_description).toBe(once.option_description);
    expect(entry.option_description).toBe('How strong it is.');
  });
});

describe('withContributedContent', () => {
  it('merges served text', () => {
    expect(JSON.parse(withContributedContent('template', JSON.stringify(template()), 'dataFlow', [example()]))).toEqual(
      withContributedFields(template(), 'dataFlow', [example()]),
    );
    expect(JSON.parse(withContributedContent('guide', JSON.stringify(guide()), 'dataFlow', [example()]))).toEqual(
      withContributedGuide(guide(), 'dataFlow', [example()]),
    );
  });

  it('keeps the exact bytes of text it does not change or cannot parse', () => {
    const text = `${JSON.stringify(template(), null, 2)}\n`;
    expect(withContributedContent('template', text, 'dataFlow', [])).toBe(text);
    expect(withContributedContent('template', text, 'control', [example()])).toBe(text);
    const guideText = `${JSON.stringify(guide(), null, 2)}\n`;
    expect(withContributedContent('guide', guideText, 'dataFlow', [])).toBe(guideText);
    expect(withContributedContent('template', '{ not json', 'dataFlow', [example()])).toBe('{ not json');
  });
});

// ── The catalogue ────────────────────────────────────────────────────────────────────────────

/** Every class of every module in the catalogue: `modules/<module>/data/<name>/<type>/<class>/`. */
const MODULES = path.resolve(__dirname, '../../../../modules');
const CLASS_TYPES = ['component', 'securityBoundary', 'dataFlow', 'data', 'control', 'issue'] as const;

/** A catalogue class as its module serves it (authoring key normalised, operation fields added); null guide: none. */
type CatalogueClass = { file: string; type: (typeof CLASS_TYPES)[number]; template: string; guide: string | null };

const silent = { log: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, verbose: () => undefined };

async function catalogue(): Promise<CatalogueClass[]> {
  const out: CatalogueClass[] = [];
  const dirs = (dir: string) =>
    fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)) : [];
  for (const module of dirs(MODULES)) {
    const dataDir = path.join(module, 'data');
    for (const named of dirs(dataDir)) {
      for (const type of CLASS_TYPES) {
        for (const classDir of dirs(path.join(named, type))) {
          if (!fs.existsSync(path.join(classDir, 'schema.json'))) continue;
          const served = new DtFileOpaModule(dataDir, path.basename(named), {}, silent as any);
          (served as any).dbOps = { getAttribute: async () => path.relative(dataDir, classDir) };
          out.push({
            file: path.relative(MODULES, classDir),
            type,
            template: await served.getClassTemplate('c'),
            guide: fs.existsSync(path.join(classDir, 'guide.json')) ? await served.getClassGuide('c') : null,
          });
        }
      }
    }
  }
  return out;
}

let CLASSES: CatalogueClass[] = [];
beforeAll(async () => {
  CLASSES = await catalogue();
});
/** The catalogue as it was surveyed: a floor, so a moved folder cannot make these tests pass on nothing. */
const AT_LEAST = { component: 29, securityBoundary: 10, dataFlow: 20, data: 6, control: 16, issue: 5 };

/** One sample contribution for every class type that may receive one. */
const SAMPLE: AttributeContributions = {
  prefix: 'example',
  contributions: [
    {
      classTypes: [...ALL_TYPES],
      properties: { dtx_example_kex: { type: 'string', title: 'Key exchange' } },
      category: { type: 'Category', label: 'Example', elements: [{ type: 'Control', scope: '#/properties/dtx_example_kex' }] },
      guide: [{ option_name: 'dtx_example_kex', option_description: 'Sample.' }],
    },
  ],
};

describe('the catalogue', () => {
  it('is all there', () => {
    for (const type of CLASS_TYPES) expect(CLASSES.filter((c) => c.type === type).length, type).toBeGreaterThanOrEqual(AT_LEAST[type]);
  });

  it('comes out of the merge as it went in when nothing is contributed', () => {
    for (const c of CLASSES) {
      const template = JSON.parse(c.template);
      expect(withContributedFields(template, c.type, []), c.file).toBe(template);
      expect(withContributedContent('template', c.template, c.type, []), c.file).toBe(c.template);
      if (c.guide === null) continue;
      const guide = JSON.parse(c.guide);
      expect(withContributedGuide(guide, c.type, []), c.file).toBe(guide);
    }
  });

  it('keeps every class\'s own properties, categories and guide entries when a field is contributed, and adds only that field', () => {
    for (const c of CLASSES) {
      const template = JSON.parse(c.template);
      const out: any = withContributedFields(template, c.type, [SAMPLE]);
      if (c.type === 'issue') {
        expect(out, c.file).toBe(template);
        continue;
      }
      const { dtx_example_kex, ...own } = out.schema.properties;
      expect(own, c.file).toEqual(template.schema.properties);
      expect(Object.keys(own), c.file).toEqual(Object.keys(template.schema.properties));
      expect(dtx_example_kex, c.file).toEqual({ type: 'string', title: 'Key exchange' });
      expect(out.uischema.elements.slice(1), c.file).toEqual(template.uischema.elements);
      expect(out.uischema.elements[0].label, c.file).toBe('Example');
      expect({ ...out.uischema, elements: [] }, c.file).toEqual({ ...template.uischema, elements: [] });
      if (c.guide === null) continue;
      const guide = JSON.parse(c.guide);
      const merged: any[] = withContributedGuide(guide, c.type, [SAMPLE]) as any[];
      expect(merged.slice(0, -1), c.file).toEqual(guide);
      expect(merged.at(-1).option_name, c.file).toBe('dtx_example_kex');
    }
  });

  // Root binding and rules are covered by the same-object test above: nothing is dropped from any catalogue class.
  it('names no contributed key in any class scope', () => {
    for (const c of CLASSES) expect(scopesIn(JSON.parse(c.template)).filter((s) => s.includes('dtx_')), c.file).toEqual([]);
  });

  it('has no class root with a rule or a read-only option that would reach a contributed category', () => {
    // An issue class receives no contribution, and its form need not have categories.
    for (const c of CLASSES.filter((of) => of.type !== 'issue')) {
      const uischema = JSON.parse(c.template).uischema;
      expect(uischema.type, c.file).toBe('Categorization');
      expect(uischema.rule, c.file).toBeUndefined();
      expect(uischema.options?.readonly, c.file).toBeUndefined();
      expect(uischema.options?.readOnly, c.file).toBeUndefined();
    }
  });

  it('has no class schema with a root keyword that could constrain a contributed value', () => {
    const reaching = [
      '$ref',
      '$dynamicRef',
      '$recursiveRef',
      'definitions',
      '$defs',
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
    for (const c of CLASSES) {
      const schema = JSON.parse(c.template).schema;
      expect(reaching.filter((k) => k in schema), c.file).toEqual([]);
      expect([undefined, true], c.file).toContain(schema.additionalProperties);
    }
  });
});
