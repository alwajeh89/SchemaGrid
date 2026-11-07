import { defineConfig } from '@playwright/test'
declare const process: { env: Record<string, string | undefined> }
// Each browser initializes Monaco and an ELK worker. Bound concurrent cold starts;
// keep the existing assertions, timeouts and zero-retry behavior unchanged.
// PW_CHANNEL=chrome runs against an installed Chrome when Playwright's own browser is absent.
// PW_WORKERS overrides the worker count (use 1 on machines with little free memory).
export default defineConfig({ testDir: './e2e', workers: Number(process.env.PW_WORKERS) || 2, use: { baseURL: 'http://127.0.0.1:4173', trace: 'on-first-retry', ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) }, webServer: { command: 'npm run dev -- --host 127.0.0.1 --port 4173', url: 'http://127.0.0.1:4173', reuseExistingServer: true } })
