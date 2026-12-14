// Loads the packaged module the way the platform does: the tarball extracted outside this package (so no
// package.json governs it), dt-core resolved from a node_modules beside it, and the engine loaded through the native
// dynamic import. Runs the load probe and one query over a tiny fake driver. Run after `pnpm build`:
//   node test/load-package.cjs
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const tarball = path.join(root, 'dist', `dethernety-graph-tools-${version}.tar.gz`);
// dt-core's exports do not include package.json; the workspace link in this package's node_modules is the package.
const dtCore = realpathSync(path.join(root, 'node_modules', '@dethernety', 'dt-core'));

const dir = mkdtempSync(path.join(tmpdir(), 'graph-tools-package-'));
const rows = {
  modelExists: [{ id: 'm' }],
  rootBoundaries: [{ id: 'z' }],
  childBoundaries: [],
  boundaries: [{ id: 'z', name: 'Z', represented: [] }],
  components: [
    { id: 'a', name: 'A', type: 'EXTERNAL_ENTITY', crownJewel: null, parents: [['z']], classes: [], represented: [] },
    { id: 'b', name: 'B', type: 'STORE', crownJewel: true, parents: [['z']], classes: [], represented: [] },
  ],
  flows: [{ id: 'f', name: 'F', sources: [['a']], targets: [['b']], data: [], classes: [] }],
  jewelExposures: [{ id: 'b', exposures: 1 }],
};

(async () => {
  try {
    execFileSync('tar', ['xzf', tarball, '-C', dir]);
    mkdirSync(path.join(dir, 'node_modules', '@dethernety'), { recursive: true });
    symlinkSync(dtCore, path.join(dir, 'node_modules', '@dethernety', 'dt-core'), 'dir');
    const entry = path.join(dir, 'dethernety', 'dethernety-graph-tools', 'DethernetyGraphToolsModule.js');
    const Module = require(entry).default;
    // The fake answers by query text; the texts are the same from either copy.
    const { GRAPH_READS } = await import('@dethernety/dt-core/graph-read');
    const byText = new Map(Object.entries(GRAPH_READS).map(([name, text]) => [text, name]));
    const driver = {
      session: () => ({
        executeRead: (work) => work({ run: async (cypher) => ({ records: rows[byText.get(cypher)].map((r) => ({ toObject: () => r })) }) }),
        close: async () => {},
      }),
    };
    const mod = new Module(driver, { error: console.error, debug() {}, log() {} });
    const meta = await mod.getMetadata();
    const sdl = await mod.getSchemaExtension();
    mod.getResolvers({ databaseName: 'memgraph' });
    const answer = JSON.parse(await mod.answer('reach', 'm', JSON.stringify({ contract: 1, origins: { kind: 'external' } })));
    if (meta.version !== version || !sdl.includes('graphReach(') || answer.contract !== 1 || answer.jewels.byOutcome.route !== 1) {
      throw new Error('the packaged module answered unexpectedly');
    }
    console.log(`the packaged ${meta.name} ${meta.version} loads and answers`);
  } catch (err) {
    console.error(`the packaged module failed: ${err && err.message}`);
    process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
