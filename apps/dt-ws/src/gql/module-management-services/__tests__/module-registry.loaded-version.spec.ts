import { ModuleRegistryService } from '../module-registry.service';

/** The version a loaded module reports, as the held evaluation names it in its stamps. */
const loadedVersion = (entries: Record<string, { isHealthy: boolean; version?: unknown }>, name: string) =>
  ModuleRegistryService.prototype.getLoadedModuleVersion.call({ customModules: new Map(Object.entries(entries)) } as any, name);

describe('ModuleRegistryService.getLoadedModuleVersion', () => {
  it('gives a healthy module\'s reported version, and nothing for a module unloaded, unhealthy or without a real version', () => {
    expect(loadedVersion({ m: { isHealthy: true, version: '1.2.3' } }, 'm')).toBe('1.2.3');
    expect(loadedVersion({}, 'm')).toBeUndefined();
    expect(loadedVersion({ m: { isHealthy: false, version: '1.2.3' } }, 'm')).toBeUndefined();
    for (const version of ['', 'unknown', undefined, 3]) expect(loadedVersion({ m: { isHealthy: true, version } }, 'm')).toBeUndefined();
  });
});
