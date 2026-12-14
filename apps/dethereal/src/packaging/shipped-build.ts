import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Options } from 'tsup'
import { shippedChecks } from './metafile-checks.js'

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { version } = JSON.parse(readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')) as { version: string }

/** The developer build: the shipped options with the save's fault hook kept (`DETHEREAL_DEV_FAULT`). Never published. */
export const devBuildDefine = { __DETHEREAL_DEV__: 'true' } as const

/**
 * The options every shipped build uses, and every test that builds the server
 * spreads, so tests exercise what ships: everything bundled (the package has no
 * runtime dependencies; a plugin install gets no node_modules), minified with
 * names kept, `cross-fetch` served by Node's own fetch, `yaml` from its ES module build, and the build-time
 * checks (nothing left for run time, process starts only where allowed,
 * licenses, notices, no build-machine paths). The package's version is stamped in
 * as `__DETHEREAL_VERSION__`, which the server reports.
 */
export const shippedBuild: Options = {
  format: ['esm'],
  target: 'node20',
  bundle: true,
  noExternal: [/.*/],
  minify: true,
  keepNames: true,
  sourcemap: false,
  dts: false,
  esbuildPlugins: [shippedChecks()],
  // `__DETHEREAL_DEV__` is false here, so the developer-only fault hook is dropped; only `build:dev` turns it on.
  define: { __DETHEREAL_VERSION__: JSON.stringify(version), __DETHEREAL_DEV__: 'false' },
  esbuildOptions(options) {
    options.mainFields = ['module', 'main']
    options.legalComments = 'none'
    options.alias = {
      ...options.alias,
      'cross-fetch': path.join(pkgRoot, 'src', 'packaging', 'fetch.ts'),
      // yaml's Node build is CommonJS and keeps require('process') and require('buffer'); its browser build is ES modules.
      yaml: path.join(pkgRoot, 'node_modules', 'yaml', 'browser', 'index.js'),
    }
    options.logOverride = { ...options.logOverride, 'direct-eval': 'error' }
  },
}
