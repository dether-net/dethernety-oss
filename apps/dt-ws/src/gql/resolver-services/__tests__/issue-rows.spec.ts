import neo4j from 'neo4j-driver';
import { isExposureLinkSettled } from '../shared/issues/contract';
import { targetName, toEntryRow, toIssueRow } from '../shared/issues/rows';

const ISSUE = { id: 'i1', name: 'An issue', status: 'open', rev: neo4j.int(3), className: 'Vulnerability', createdBy: 'a', createdAt: 't0', updatedBy: 'b', updatedAt: 't1' };

function row(over: Record<string, unknown> = {}, issue: Record<string, unknown> = {}) {
  const record: Record<string, unknown> = { classes: [{ id: 'c', name: 'Class' }], survivors: [], noteCount: neo4j.int(2), models: [], links: [], ...over, issue: { ...ISSUE, ...issue } };
  return toIssueRow({ get: (key) => record[key] });
}

const link = (over: Record<string, unknown> = {}, props: Record<string, unknown> = {}) => ({
  props: { id: 'l1', kind: 'exposure', targetId: 'x1', name: 'Old name', linkedBy: 'a', linkedAt: 't0', ...props },
  modelIds: ['m1'],
  owners: neo4j.int(1),
  target: { name: 'New name' },
  ...over,
});

describe('an issue row', () => {
  it('has every field, null where nothing is stored', () => {
    expect(row()).toEqual({
      id: 'i1',
      name: 'An issue',
      description: null,
      severity: null,
      status: 'open',
      closeReason: null,
      statusNote: null,
      closedBy: null,
      closedAt: null,
      owner: null,
      dueDate: null,
      externalUrl: null,
      attributes: null,
      issueClass: { id: 'c', name: 'Class' },
      models: [],
      links: [],
      noteCount: 2,
      duplicateOf: null,
      rev: 3,
      createdBy: 'a',
      createdAt: 't0',
      updatedBy: 'b',
      updatedAt: 't1',
    });
  });

  it('remembers the class and the survivor by name once they are gone', () => {
    expect(row({ classes: [] }).issueClass).toEqual({ id: null, name: 'Vulnerability' });
    expect(row({}, { duplicateOfName: 'Stayed' }).duplicateOf).toEqual({ id: null, name: 'Stayed' });
    expect(row({ survivors: [{ id: 's', name: 'Now' }] }, { duplicateOfName: 'Then' }).duplicateOf).toEqual({ id: 's', name: 'Now' });
  });

  it('a stored value outside its vocabulary, and attributes that are no object, read as not set', () => {
    expect(row({}, { severity: 'severe', closeReason: 'x', status: 'x', attributes: 'not json' })).toMatchObject({
      severity: null,
      closeReason: null,
      status: 'open',
      attributes: null,
    });
    expect(row({}, { attributes: '[1]' }).attributes).toBeNull();
    expect(row({}, { attributes: '{"a":[1]}' }).attributes).toEqual({ a: [1] });
    expect(row({ links: [link({}, { kind: 'nonsense' })] }).links).toEqual([]);
  });

  it('gives each model once by name, and the links in the order they were made', () => {
    const models = [{ id: 'm2', name: 'Bank' }, { id: 'm1', name: 'Shop' }];
    const { links, ...issue } = row({ models: [...models].reverse(), links: [link({ modelIds: ['m2', 'm1'] }, { id: 'l2', linkedAt: 't2' }), link()] });
    expect(issue.models).toEqual(models);
    expect(links.map((l) => [l.id, l.modelIds])).toEqual([['l1', ['m1']], ['l2', ['m1', 'm2']]]);
  });
});

describe('the state of a link', () => {
  const stateOf = (over: Record<string, unknown>, props = {}) => {
    const [l] = row({ links: [link(over, props)] }).links;
    return { state: l.state, name: l.name, dispositionKind: l.dispositionKind, needsReview: l.needsReview, treatment: l.treatment, settled: isExposureLinkSettled(l) };
  };
  const none = { dispositionKind: null, needsReview: false, treatment: null, settled: false };

  it('present under its current name, gone under the remembered one', () => {
    expect(stateOf({})).toEqual({ ...none, state: 'present', name: 'New name' });
    expect(stateOf({ target: null, owners: 0 })).toEqual({ ...none, state: 'gone', name: 'Old name', settled: true });
    expect(stateOf({ owners: neo4j.int(0) })).toEqual({ ...none, state: 'gone', name: 'Old name', settled: true });
  });

  it.each([
    ['AFFIRMED', false, 'present', false],
    ['SUPERSEDED', false, 'superseded', false],
    ['RISK_ACCEPTED', false, 'dispositioned', true],
    ['RISK_ACCEPTED', true, 'dispositioned', false],
    ['WAIVED', false, 'dispositioned', false],
  ])('%s (outdated: %s) is %s, settled: %s', (dispositionKind, stale, state, settled) => {
    const target = { name: 'New name', dispositionKind, dispositionStale: stale };
    expect(stateOf({ target })).toEqual({ ...none, state, name: 'New name', dispositionKind, needsReview: stale, settled });
  });

  it('a disposition of an unknown kind is dispositioned, without a kind, and not settled', () => {
    expect(stateOf({ target: { name: 'n', dispositionKind: 'NEW_KIND' } })).toMatchObject({ state: 'dispositioned', dispositionKind: null, settled: false });
  });

  it('a risk is open or closed; another kind present or gone, and never settled', () => {
    const risk = { refId: 'R-1', eventText: 'it fails', status: 'closed', treatment: 'accept' };
    expect(stateOf({ target: risk, owners: 0 }, { kind: 'risk' })).toEqual({ ...none, state: 'closed', name: 'R-1: it fails', treatment: 'accept' });
    expect(stateOf({ target: { eventText: 'it fails' }, owners: 0 }, { kind: 'risk' })).toMatchObject({ state: 'open', name: 'it fails', treatment: 'undecided' });
    expect(stateOf({ owners: 0 }, { kind: 'component' })).toMatchObject({ state: 'present' });
    // A countermeasure carries dispositions too, but a link to one is only present or gone.
    expect(stateOf({ target: { name: 'n', dispositionKind: 'WAIVED' }, owners: 0 }, { kind: 'countermeasure' })).toMatchObject({ state: 'present', dispositionKind: null });
    expect(stateOf({ target: null, owners: 0 }, { kind: 'component' })).toMatchObject({ state: 'gone', settled: false });
  });
});

it('a remembered name is one line of at most 200 characters', () => {
  expect(targetName('component', { name: 'a\nb' })).toBe('a b');
  expect(targetName('component', { name: 'x'.repeat(300) })).toHaveLength(200);
  expect(targetName('component', { name: null })).toBe('');
});

it('a long name of a target, a model or a class is cut to what a link remembers', () => {
  const name = 'x'.repeat(400);
  const issue = row({ classes: [{ id: 'c', name }], models: [{ id: 'm1', name }], links: [link({ target: { name } })] });
  expect([issue.issueClass, issue.models[0], issue.links[0]].map((v) => v.name)).toEqual(Array(3).fill('x'.repeat(200)));
});

it('a log entry has every field, and one of no known kind is left out', () => {
  const base = { id: 'e', by: 'a', at: 't' };
  expect(toEntryRow({ ...base, kind: 'linked', items: ['x'], seq: neo4j.int(1) })).toEqual({
    ...base,
    kind: 'linked',
    text: null,
    editedAt: null,
    field: null,
    from: null,
    to: null,
    items: ['x'],
  });
  expect(toEntryRow({ ...base, kind: 'x' })).toBeNull();
});
