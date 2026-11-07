import { defineConfig } from 'vitest/config'

// Generated QA tiers: seeded property, fuzz, metamorphic and live-database suites.
// Pure engines run in Node; files needing a DOM opt in with `@vitest-environment jsdom`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/tests/qa/**/*.test.ts'],
    testTimeout: 600_000,
    hookTimeout: 120_000,
    // Bounded parallelism: the machine also runs a dev server and browsers.
    maxWorkers: 2,
  },
})
