/**
 * The developer build: the shipped build with the save's fault hook kept (`DETHEREAL_DEV_FAULT`), into `dist/`, for
 * rehearsing timeouts and crashes. Never published: `prepack` runs the shipped build, which drops the hook.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'tsup'
import { devBuildDefine, shippedBuild } from './shipped-build.js'

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

await build({
  ...shippedBuild,
  define: { ...shippedBuild.define, ...devBuildDefine },
  config: false,
  entry: { index: path.join(pkgRoot, 'src', 'index.ts') },
  outDir: path.join(pkgRoot, 'dist'),
  clean: true,
})
