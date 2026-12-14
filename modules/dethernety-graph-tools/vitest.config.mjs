import { defineConfig } from 'vitest/config'

// The unit tests run the module against a fake runner: no database, no container. The database suite is
// vitest.e2e.config.mjs. Tests live outside src/ so tsc, which builds only src/**, never compiles them.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
  },
})
