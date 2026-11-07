import { defineConfig } from '@playwright/test'
export default defineConfig({testDir:'./benchmarks',workers:1,timeout:360_000,use:{...(process.env.PW_CHANNEL?{channel:process.env.PW_CHANNEL}:{}),baseURL:'http://127.0.0.1:4173'},outputDir:'test-results/benchmarks',webServer:{command:'npm run dev -- --host 127.0.0.1 --port 4173',url:'http://127.0.0.1:4173',reuseExistingServer:true}})
