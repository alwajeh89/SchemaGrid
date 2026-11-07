// Minimal Node typings for the QA tiers (they run under Vitest in Node; the app has no @types/node).
declare const process: { env: Record<string, string | undefined>; memoryUsage(): { heapUsed: number } }
declare module 'node:fs' {
  export function appendFileSync(path: string, data: string): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function writeFileSync(path: string, data: string): void
  export function readFileSync(path: string, encoding: 'utf8'): string
}
declare module 'node:module' {
  export function createRequire(url: string): (id: string) => unknown
}
