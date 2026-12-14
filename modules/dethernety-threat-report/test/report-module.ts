// The report module for the e2e suites. In production the module loads dt-core's ESM subpaths through a
// `new Function` import (it compiles to CommonJS); under vitest's module runner that import has no callback and
// throws. So the suites hand the module vitest's own import for each loader, as the unit tests do. Without this, the
// shared model read fails every run, and zoning and the operation rules silently degrade to their fallbacks.
import type { Driver } from 'neo4j-driver';
import DethernetyThreatReportModule from '../src/DethernetyThreatReportModule';

const quiet = { log: () => {}, error: () => {}, warn: () => {}, debug: () => {}, verbose: () => {} } as never;

export function reportModule(driver: Driver): DethernetyThreatReportModule {
  const module = new DethernetyThreatReportModule(driver, quiet);
  Object.assign(module, {
    loadGraphRead: () => import('@dethernety/dt-core/graph-read'),
    loadZoningEngine: () => import('@dethernety/dt-core/zone-determination'),
    loadOperationRules: () => import('@dethernety/dt-core/operation-determination'),
  });
  return module;
}
