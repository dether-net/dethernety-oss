import { describe, expect, it } from 'vitest';
import { ASSISTANT_NAMESPACE_UUID, MODULE_CLASS_NAMESPACE_UUID } from '../constants';
import { deriveAnalysisClassId, deriveClassId } from '../identity';
import { uuidv5 } from '../uuid-v5';

// Class ids are stored in the graph, so their derivation must never change. Every expected id below
// was computed with the `uuid` package's v5 (11.1.1), which derived these ids before the built-in
// implementation replaced it.
describe('uuidv5', () => {
  it('matches the RFC example (www.example.com in the DNS namespace)', () => {
    expect(uuidv5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('accepts an upper-case namespace', () => {
    expect(uuidv5('www.example.com', '6BA7B810-9DAD-11D1-80B4-00C04FD430C8')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('refuses a namespace that is not a UUID', () => {
    expect(() => uuidv5('x', 'not-a-uuid')).toThrow(TypeError);
    expect(() => uuidv5('x', '6ba7b810-9dad-11d1-80b4')).toThrow(TypeError);
    expect(() => uuidv5('x', '6ba7b8109dad11d180b400c04fd430c8')).toThrow(TypeError);
    expect(() => uuidv5('x', '6ba7b810-9dad-11d1-80b4-00c04fd430c8zz')).toThrow(TypeError);
    expect(() => uuidv5('x', '6ba7b810-9dad-11d1-80b4-00c04fd430zz')).toThrow(TypeError);
  });
});

describe('deriveClassId keeps the ids the uuid package derived', () => {
  it.each([
    ['dethernety-general', 'componentClasses', 'Web Server', 'f907fef4-03bd-5100-8509-7f002b2e1359'],
    ['dethernety-general', 'dataFlowClasses', 'HTTPS', '50a67ca1-f532-5d50-aa04-1bace5260ab8'],
    ['myModule', 'controlClasses', 'Multi-Factor Authentication', '9795016a-6b69-55e9-8071-aba6d58f1d89'],
    ['mitre-frameworks', 'securityBoundaryClasses', 'Cloud Account', '1f6a4c11-0955-583c-82a7-185df97841a1'],
    ['m', 'issueClasses', 'Ünïcödé — 日本語 😀', 'f097ed1a-c61f-54cd-96e8-f1b6ef4c8613'],
  ] as const)('%s / %s / %s', (moduleName, kind, className, expected) => {
    expect(deriveClassId(moduleName, kind, className)).toBe(expected);
    expect(uuidv5(`${moduleName}::${kind}::${className}`, MODULE_CLASS_NAMESPACE_UUID)).toBe(expected);
  });
});

describe('deriveAnalysisClassId keeps the LangGraph assistant ids', () => {
  it.each([
    ['Analysis Copilot', 'c672a797-a90f-5bcf-8936-1fabcf2d23ac'],
    ['Hidden Edges Discovery', '17ba825c-e4ff-52b4-b525-3c470b57eb91'],
  ])('%s', (graphName, expected) => {
    expect(deriveAnalysisClassId(graphName)).toBe(expected);
    expect(uuidv5(graphName, ASSISTANT_NAMESPACE_UUID)).toBe(expected);
  });
});
