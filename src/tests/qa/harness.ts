import fc from 'fast-check'
import { appendFileSync, mkdirSync } from 'node:fs'

/**
 * Seeded property runner for the generated QA tiers.
 *
 * - Every property has a fixed seed derived from its name, so runs are reproducible.
 * - `QA_SCALE` multiplies the number of runs (extended tier); `QA_SEED` overrides every seed.
 * - Replay one failure exactly with fast-check's own replay parameters:
 *   `QA_ONLY="<property name>" QA_SEED=<seed> QA_PATH=<path> npm run test:property`
 * - Each run appends one JSON line to qa-results/cases.jsonl (family, name, executed runs,
 *   seed, duration, result) so reports count executed cases, not declared ones.
 */
const OUT_DIR = 'qa-results'
const scale = Math.max(.01, Number(process.env.QA_SCALE ?? 1) || 1)
const seedOf = (name: string) => { let hash = 2166136261; for (const character of name) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619); return hash | 0 }
export const runsFor = (base: number) => Math.max(1, Math.round(base * scale))

interface Details { failed: boolean; numRuns: number; seed: number; counterexamplePath: string | null; counterexample: unknown; errorInstance: unknown; numSkips: number }
function record(family: string, name: string, details: Details, ms: number) {
  mkdirSync(OUT_DIR, { recursive: true })
  const entry = { family, name, runs: details.numRuns, skipped: details.numSkips, seed: details.seed, path: details.counterexamplePath, ms: Math.round(ms), passed: !details.failed, recordedAt: new Date().toISOString() }
  appendFileSync(`${OUT_DIR}/cases.jsonl`, `${JSON.stringify(entry)}\n`)
}
function parameters(name: string, numRuns: number) {
  const only = process.env.QA_ONLY
  const replay = only === name && process.env.QA_PATH ? { path: process.env.QA_PATH } : {}
  return { numRuns: runsFor(numRuns), seed: process.env.QA_SEED !== undefined ? Number(process.env.QA_SEED) : seedOf(name), ...replay }
}
function failure(name: string, details: Details) {
  const shown = JSON.stringify(details.counterexample, (_key, value) => typeof value === 'bigint' ? `${value}n` : value)?.slice(0, 4000)
  const cause = details.errorInstance instanceof Error ? details.errorInstance.message : String(details.errorInstance)
  return new Error(`Property “${name}” failed after ${details.numRuns} runs.\nReplay: QA_ONLY="${name}" QA_SEED=${details.seed} QA_PATH=${details.counterexamplePath}\nCounterexample: ${shown}\nCause: ${cause}`)
}

export function property<T>(family: string, name: string, arbitrary: fc.Arbitrary<T>, predicate: (value: T) => void, numRuns: number) {
  const started = performance.now()
  const details = fc.check(fc.property(arbitrary, value => { predicate(value) }), parameters(name, numRuns)) as unknown as Details
  record(family, name, details, performance.now() - started)
  if (details.failed) throw failure(name, details)
}

export async function asyncProperty<T>(family: string, name: string, arbitrary: fc.Arbitrary<T>, predicate: (value: T) => Promise<void>, numRuns: number) {
  const started = performance.now()
  const details = await fc.check(fc.asyncProperty(arbitrary, async value => { await predicate(value) }), parameters(name, numRuns)) as unknown as Details
  record(family, name, details, performance.now() - started)
  if (details.failed) throw failure(name, details)
}

/** Deterministic PRNG for structured builders driven by a fast-check-generated seed. */
export function prng(seed: number) {
  let state = seed >>> 0 || 1
  const next = () => { state |= 0; state = state + 0x6d2b79f5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  const pick = <T,>(items: readonly T[]) => items[int(0, items.length - 1)]
  const chance = (probability: number) => next() < probability
  return { next, int, pick, chance }
}
