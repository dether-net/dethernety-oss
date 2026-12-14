import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cssInjectedByJsPlugin from 'vite-plugin-css-injected-by-js'
import path from 'path'

// The host owns the one GraphQL client; a second copy in the bundle would bypass it. Any `@apollo/` import, direct or
// through a dependency, fails the build.
const noApolloClient = {
  name: 'no-apollo-client',
  enforce: 'pre',
  resolveId(source, importer) {
    if (/^@apollo\//.test(source)) this.error(`the bundle must not carry the Apollo client: ${source} imported by ${importer ?? 'the entry'}`)
    return null
  },
}

export default defineConfig({
  plugins: [noApolloClient, vue(), cssInjectedByJsPlugin()],
  resolve: {
    alias: {
      // Use the host's Vue runtime to avoid bundling a second copy.
      vue: path.resolve(__dirname, 'externals/vue-shim.js'),
    },
  },
  build: {
    target: 'esnext',
    lib: {
      entry: './index.js',
      name: 'ThreatReportModule',
      fileName: () => 'bundle.js',
      formats: ['es'],
    },
    rollupOptions: {
      output: {
        format: 'es',
        inlineDynamicImports: true,
        manualChunks: undefined,
      },
    },
    cssCodeSplit: false, // ensure CSS goes into the JS for injection
    outDir: './dist',
    emptyOutDir: true,
  },
})
