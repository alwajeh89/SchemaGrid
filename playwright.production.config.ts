import { defineConfig } from '@playwright/test'
// Runs against the built dist/ served like Netlify (scripts/preview-dist.mjs applies dist/_headers,
// including the Content-Security-Policy). Build first: npm run build.
export default defineConfig({testDir:'./e2e/production',testMatch:'**/*.smoke.ts',workers:1,timeout:60000,outputDir:'test-results/production',use:{...(process.env.PW_CHANNEL?{channel:process.env.PW_CHANNEL}:{}),baseURL:'http://127.0.0.1:4180'},webServer:{command:'node scripts/preview-dist.mjs --port 4180',url:'http://127.0.0.1:4180',reuseExistingServer:false}})
