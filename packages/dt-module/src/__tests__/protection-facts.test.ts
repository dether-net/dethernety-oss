import { readFileSync } from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import * as core from '@dethernety/dt-core/protection-facts';
import * as local from '../protection-facts';

/**
 * dt-module's protection facts are a copy of dt-core's: dt-module is CommonJS and cannot load ESM-only dt-core at run
 * time. Both copies must export the same values, their types must be the same, and their two source files must be
 * equal byte for byte.
 */

/** True only when the two types are identical, not merely assignable to each other. */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('dt-module protection facts: the same as dt-core', () => {
  // The value checks run against dt-core's build, which a test run does not rebuild. This one reads both sources, so a
  // change to one copy alone fails here even with a stale build.
  it('holds the same source, byte for byte', () => {
    const here = readFileSync(path.join(__dirname, '..', 'protection-facts.ts'));
    const there = readFileSync(path.join(__dirname, '..', '..', '..', 'dt-core', 'src', 'dt-link-values', 'protection-facts.ts'));
    expect(here.equals(there)).toBe(true);
  });

  it('exports the same names and the same values', () => {
    expect(Object.keys(local).sort()).toEqual(Object.keys(core).sort());
    for (const name of Object.keys(core) as (keyof typeof core)[]) expect(local[name]).toEqual(core[name]);
  });

  it('declares the same types (checked by the type check)', () => {
    const same: [
      Equal<local.SecrecyPeriod, core.SecrecyPeriod>,
      Equal<local.ProtectionFactValue<'a'>, core.ProtectionFactValue<'a'>>,
      Equal<local.EnumFactDescriptor<local.SecrecyPeriod>, core.EnumFactDescriptor<core.SecrecyPeriod>>,
      Equal<local.YearFactDescriptor, core.YearFactDescriptor>,
    ] = [true, true, true, true];
    expect(same.every(Boolean)).toBe(true);
  });
});
