import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    // Generated property/stress tiers run through vitest.qa.config.ts (npm run test:property).
    exclude: ['e2e/**', 'benchmarks/**', 'node_modules/**', 'dist/**', 'src/tests/qa/**'],
  },
})
