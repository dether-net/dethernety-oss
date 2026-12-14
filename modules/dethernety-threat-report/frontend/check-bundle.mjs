// Run after `vite build`: the bundle carries the graph-routes engine, which the Reachability view computes with. (The
// build itself refuses the Apollo client: see `no-apollo-client` in vite.config.mjs.)
import { readFileSync } from 'node:fs'

const bundle = readFileSync(new URL('./dist/bundle.js', import.meta.url), 'utf8')
// A message only the engine's choke-point computation throws: minification keeps strings, never names.
if (!bundle.includes('bypassed node without a witness')) {
  console.error('check-bundle: the graph-routes engine is missing')
  process.exit(1)
}
console.log('check-bundle: engine bundled')
