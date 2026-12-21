// The module's version, wherever it is stated: the package, the manifest, the metadata the platform lists, and the
// exports' footer. They move together.
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

import DethernetyThreatReportModule from '../DethernetyThreatReportModule';
// @ts-expect-error -- the frontend libraries are plain JS without declarations
import { MODULE_VERSION } from '../../frontend/lib/moduleInfo.js';
import { logger } from './report-db';

const MODULE = path.resolve(__dirname, '../..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(MODULE, file), 'utf8'));

describe('the module version', () => {
  it('is 2.7.0 in the package, the manifest, the metadata and the exports', () => {
    const metadata = new DethernetyThreatReportModule({} as never, logger as never).getMetadata();
    expect([read('package.json').version, read('manifest.json').version, metadata.version, MODULE_VERSION]).toEqual(['2.7.0', '2.7.0', '2.7.0', '2.7.0']);
  });
});
