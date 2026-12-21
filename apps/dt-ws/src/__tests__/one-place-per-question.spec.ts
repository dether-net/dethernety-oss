import * as fs from 'fs';
import * as path from 'path';

/**
 * How a stored copy is protected is asked by the link fields modules contribute, and how a connection agrees its keys by
 * the data flow's class. The platform has no field of its own for either, and derives none from class answers: a second
 * place for the same question gives two answers that can disagree. This reads the shipped source of the packages, the
 * apps and the modules, so such a field cannot come back unnoticed.
 */

const ROOT = path.resolve(__dirname, '../../../..');
const SOURCES = ['packages/dt-core/src', 'packages/dt-module/src', 'apps/dt-ws/src', 'apps/dt-ws/schema', 'apps/dt-ui/src', 'modules'];
const SHIPPED = /\.(ts|js|mjs|vue|graphql|rego|json)$/;
const SKIPPED = new Set(['node_modules', 'dist', 'embeddings', '__tests__', 'schema-noauth.graphql']);

const PLATFORM_FIELDS = new RegExp(
  [
    'protection_(?:at_rest|reason|key_custody)',
    'PROTECTION_LINK_FIELDS',
    '[kK]eyExchange',
    'KEY_EXCHANGE_FACT',
    'dethernety_facts',
    'STORAGE_ENCRYPTION_ATTRIBUTES',
    'storage_encrypted',
  ].join('|'),
);

function* shipped(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* shipped(full);
    else if (entry.isFile() && SHIPPED.test(entry.name)) yield full;
  }
}

describe('one place per question', () => {
  it('has no platform field for a copy\'s protection or a flow\'s key exchange in the shipped source', () => {
    const files = SOURCES.flatMap((source) => [...shipped(path.join(ROOT, source))]);
    // Every part is read: a moved folder must not turn this into a search of nothing.
    for (const source of SOURCES) expect([source, files.some((f) => f.startsWith(path.join(ROOT, source)))]).toEqual([source, true]);
    const found = files.filter((file) => PLATFORM_FIELDS.test(fs.readFileSync(file, 'utf8'))).map((file) => path.relative(ROOT, file));
    expect(found).toEqual([]);
  });
});
