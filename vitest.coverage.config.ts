import { defineConfig } from 'vitest/config'

// Coverage run: the regular unit suite plus the generated QA tiers (at reduced QA_SCALE),
// measured with V8 over the application's logic modules.
export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/tests/**/*.test.{ts,tsx}'],
    exclude: ['e2e/**', 'benchmarks/**', 'node_modules/**', 'dist/**', '**/*.local.test.ts'],
    testTimeout: 600_000,
    maxWorkers: 2,
    coverage: {
      provider: 'v8',
      include: ['src/features/**/*.ts', 'src/models/**/*.ts', 'src/stores/**/*.ts', 'src/lib/**/*.ts'],
      exclude: ['src/**/*.worker.ts', 'src/lib/monacoRuntime.ts', 'src/lib/motionFeatures.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'qa-results/coverage',
    },
  },
})
