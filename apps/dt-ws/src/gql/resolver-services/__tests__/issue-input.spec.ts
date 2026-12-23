import { RISK_CAPS } from '@dethernety/dt-module';
import { ISSUE_CAPS } from '../shared/issues/contract';
import { IssueError } from '../shared/issues/errors';
import { validateCreate, validateDuplicates, validateFields, validateIds, validateNote, validateStatusChange } from '../shared/issues/input';

const refused = (work: () => unknown): string => {
  try {
    work();
  } catch (e) {
    expect(e).toBeInstanceOf(IssueError);
    expect((e as IssueError).code).toBe('ISSUE_INPUT_INVALID');
    return (e as Error).message;
  }
  throw new Error('not refused');
};

describe('the fields', () => {
  it('returns only what was supplied, with null and a blank optional text as not set', () => {
    expect(validateFields({})).toEqual({});
    expect(validateFields({ name: '  a  ', description: ' ', owner: '', severity: null, dueDate: null, externalUrl: null, attributes: {} })).toEqual({
      name: 'a',
      description: null,
      owner: null,
      severity: null,
      dueDate: null,
      externalUrl: null,
      attributes: null,
    });
    expect(validateFields({ description: ' kept as typed\n' })).toEqual({ description: ' kept as typed\n' });
  });

  it.each([
    ['name', 'n'.repeat(ISSUE_CAPS.name + 1)],
    ['name', '   '],
    ['name', null],
    ['name', 'a\u0007b'],
    ['description', 'd'.repeat(ISSUE_CAPS.description + 1)],
    ['description', 'a\u001bb'],
    ['owner', 'o'.repeat(ISSUE_CAPS.owner + 1)],
    ['severity', 'severe'],
    ['dueDate', '2026-2-1'],
    ['dueDate', '2026-02-30'],
    ['dueDate', '2026-13-01'],
  ])('%s refuses %j', (key, value) => {
    expect(refused(() => validateFields({ [key]: value }))).toContain(key);
  });

  it("caps the owner as the risk register does", () => {
    expect(ISSUE_CAPS.owner).toBe(RISK_CAPS.owner);
  });

  it('accepts a leap day', () => {
    expect(validateFields({ dueDate: '2028-02-29' })).toEqual({ dueDate: '2028-02-29' });
  });
});

describe('the external link', () => {
  it.each([
    ['https://tracker.example/browse/A-1?x=1#c', 'https://tracker.example/browse/A-1?x=1#c'],
    ['HTTP://LocalHost:80/a/../b', 'http://localhost/b'],
    ['https://host', 'https://host/'],
    ['https://host/é"<', 'https://host/%C3%A9%22%3C'],
  ])('stores %s as the parser writes it', (externalUrl, stored) => {
    expect(validateFields({ externalUrl })).toEqual({ externalUrl: stored });
    expect(validateFields({ externalUrl: stored })).toEqual({ externalUrl: stored });
  });

  it('is capped as it is stored, not as it was typed', () => {
    const typed = `https://host/${'é'.repeat(400)}`;
    expect(typed.length).toBeLessThan(ISSUE_CAPS.externalUrl);
    refused(() => validateFields({ externalUrl: typed }));
    expect(validateFields({ externalUrl: `https://host/${'a/../'.repeat(500)}b` })).toEqual({ externalUrl: 'https://host/b' });
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'ftp://host/x',
    '/relative',
    'https:host',
    'https://',
    'https://user@host/',
    'https://user:pass@host/',
    ' https://host',
    'https://host/a b',
    'java\nscript:alert(1)',
    `https://host/${'a'.repeat(ISSUE_CAPS.externalUrl)}`,
  ])('refuses %j', (externalUrl) => {
    refused(() => validateFields({ externalUrl }));
  });
});

describe('the attributes', () => {
  it('are stored as one JSON text with sorted keys, so equal values are equal text', () => {
    const attributes = validateFields({ attributes: { b: [1, 'x', true], a: 'é' } }).attributes;
    expect(attributes).toBe('{"a":"é","b":[1,"x",true]}');
    expect(validateFields({ attributes: { a: 'é', b: [1, 'x', true] } }).attributes).toBe(attributes);
  });

  it('keep a key named __proto__ as a value', () => {
    expect(validateFields({ attributes: JSON.parse('{"__proto__":"x"}') }).attributes).toBe('{"__proto__":"x"}');
  });

  it.each([
    ['a list', ['a']],
    ['a text', '{"a":1}'],
    ['a nested object', { a: { b: 1 } }],
    ['a nested list', { a: [[1]] }],
    ['a null value', { a: null }],
    ['a null in a list', { a: [null] }],
    ['a number that is not finite', { a: Infinity }],
    ['a control character in a value', { a: 'x\u0000' }],
    ['a control character in a list', { a: ['x\u0000'] }],
    ['a control character in a key', { 'a\u0000': 1 }],
    ['too long a text', { a: 'x'.repeat(ISSUE_CAPS.attributes) }],
  ])('refuse %s', (_name, attributes) => {
    refused(() => validateFields({ attributes }));
  });
});

describe('a new issue', () => {
  it('needs a class and a name, and takes distinct targets', () => {
    refused(() => validateCreate({ name: 'a' }));
    refused(() => validateCreate({ classId: 'c' }));
    expect(validateCreate({ classId: 'c', name: 'a', targetIds: ['x', 'y', 'x'] })).toEqual({ classId: 'c', fields: { name: 'a' }, targetIds: ['x', 'y'] });
    expect(validateCreate({ classId: 'c', name: 'a' }).targetIds).toEqual([]);
  });

  it('takes at most 256 ids', () => {
    const ids = Array.from({ length: 257 }, (_, i) => `t${i}`);
    expect(validateIds(ids.slice(1))).toHaveLength(256);
    refused(() => validateIds(ids));
    refused(() => validateIds('x'));
  });
});

describe('a status change', () => {
  it.each([
    ['closed', undefined, 'why'],
    ['closed', 'duplicate', 'why'],
    ['closed', 'wont_do', undefined],
    ['closed', 'wont_do', '  '],
    ['closed', 'done', undefined],
    ['open', 'fixed', undefined],
    ['resolved', undefined, undefined],
    ['on_hold', undefined, 'n'.repeat(ISSUE_CAPS.statusNote + 1)],
  ])('refuses %s with reason %s and note %j', (status, reason, note) => {
    refused(() => validateStatusChange(status, reason, note));
  });

  it('gives null for a reason and a note that were not given', () => {
    expect(validateStatusChange('in_progress', undefined, undefined)).toEqual({ status: 'in_progress', closeReason: null, statusNote: null });
    expect(validateStatusChange('closed', 'fixed', null)).toEqual({ status: 'closed', closeReason: 'fixed', statusNote: null });
    expect(validateStatusChange('closed', 'wont_do', 'why')).toEqual({ status: 'closed', closeReason: 'wont_do', statusNote: 'why' });
  });
});

describe('the issues to close as duplicates', () => {
  const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `i${i}`, expectedRev: i }));

  it('are 1 to 50, each named once', () => {
    expect(validateDuplicates('s', some(50))).toEqual(some(50));
    for (const bad of [[], some(51), [...some(2), { id: 'i0', expectedRev: 0 }], null]) refused(() => validateDuplicates('s', bad));
  });

  it('never include the one that stays, under a code of its own', () => {
    expect(() => validateDuplicates('i1', some(2))).toThrow(expect.objectContaining({ code: 'ISSUE_DUPLICATE_INVALID' }));
  });
});

describe('a note', () => {
  it('holds 1 to 4000 characters and no control characters', () => {
    expect(validateNote('two\nlines')).toBe('two\nlines');
    for (const bad of ['', ' \n', 'x'.repeat(ISSUE_CAPS.note + 1), 'a\u0000', null]) refused(() => validateNote(bad));
  });
});
