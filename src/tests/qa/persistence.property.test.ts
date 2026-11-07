// @vitest-environment node
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MAX_PROJECT_IMPORT_BYTES, deserializeProject, serializeProject } from '../../features/project-manager/persistence'
import { THEME_IDS } from '../../lib/themes'
import type { SchemaProject } from '../../models/schema'
import { PANEL_LIMITS, readPreferences } from '../../stores/usePreferences'
import { buildSchema, jsonDocument } from './generators'
import { property, prng } from './harness'
import { projectOf } from './schemaInvariants'

const FAMILY = 'Project persistence'
export const projectArb = fc.record({ seed: fc.integer(), snapshots: fc.integer({ min: 0, max: 3 }), dialect: fc.constantFrom<'postgresql' | 'mysql'>('postgresql', 'mysql'), direction: fc.constantFrom('balanced', 'horizontal', 'vertical' as const), spacing: fc.integer({ min: 40, max: 200 }), clearance: fc.integer({ min: 12, max: 80 }), zoom: fc.double({ min: .1, max: 4, noNaN: true }), name: fc.string({ maxLength: 40 }) }).map(spec => {
  const schema = buildSchema(spec.seed)
  return projectOf(schema, {
    id: `p_${spec.seed}`, name: spec.name, dialect: spec.dialect, jsonInput: JSON.stringify({ seed: spec.seed }),
    snapshots: Array.from({ length: spec.snapshots }, (_, index) => ({ id: `s${index}`, name: `Version ${index + 1}`, createdAt: '2026-10-22T00:00:00.000Z', schema: buildSchema(spec.seed + index + 1) })),
    diagram: { layoutDirection: spec.direction, nodeSpacing: spec.spacing, edgeClearance: spec.clearance, relationshipLabels: true, grid: true, viewport: { x: 10, y: -20, zoom: spec.zoom } },
  }) satisfies SchemaProject
})

type Corruption = 'truncate' | 'drop-field' | 'wrong-type' | 'duplicate-table-id' | 'dangling-relationship' | 'duplicate-column' | 'broken-index' | 'format' | 'version' | 'non-finite' | 'spacing-range' | 'too-many-snapshots'
const CORRUPTIONS: Corruption[] = ['truncate', 'drop-field', 'wrong-type', 'duplicate-table-id', 'dangling-relationship', 'duplicate-column', 'broken-index', 'format', 'version', 'non-finite', 'spacing-range', 'too-many-snapshots']
function corrupt(project: SchemaProject, kind: Corruption, seed: number): string | undefined {
  const random = prng(seed), value = structuredClone(project) as unknown as Record<string, unknown> & SchemaProject, table = value.schema.tables[0]
  switch (kind) {
    case 'truncate': { const text = serializeProject(project); return text.slice(0, random.int(1, text.length - 2)) }
    case 'drop-field': delete (value as Record<string, unknown>)[random.pick(['format', 'formatVersion', 'id', 'name', 'jsonInput', 'schema', 'snapshots', 'dialect', 'updatedAt'])]; break
    case 'wrong-type': (table as unknown as Record<string, unknown>)[random.pick(['columns', 'name', 'position', 'indexes'])] = 42; break
    case 'duplicate-table-id': value.schema.tables.push({ ...structuredClone(table), name: `${table.name}_copy`, columns: table.columns.map(column => ({ ...column, id: `${column.id}_copy` })) }); break
    case 'dangling-relationship': value.schema.relationships.push({ id: 'dangling', name: 'fk_dangling', sourceTableId: table.id, sourceColumnId: 'missing', targetTableId: table.id, targetColumnId: table.columns[0].id, cardinality: 'one-to-many', provenance: table.provenance }); break
    case 'duplicate-column': table.columns.push({ ...table.columns[0], id: `${table.columns[0].id}_dup`, name: table.columns[0].name.toUpperCase() }); break
    case 'broken-index': table.indexes.push({ id: 'ix', name: 'ix', columnIds: random.chance(.5) ? [] : ['missing'], unique: false }); break
    case 'format': (value as Record<string, unknown>).format = 'other-format'; break
    case 'version': (value as Record<string, unknown>).formatVersion = 2; break
    case 'non-finite': return serializeProject(project).replace(/"x": -?\d+(\.\d+)?/, '"x": 1e999')
    case 'spacing-range': value.diagram = { ...value.diagram!, nodeSpacing: random.pick([0, 39, 201, -5]) }; break
    case 'too-many-snapshots': value.snapshots = Array.from({ length: 101 }, (_, index) => ({ id: `s${index}`, name: 's', createdAt: '', schema: project.schema })); break
  }
  return JSON.stringify(value)
}

describe('Project persistence — generated', () => {
  it('round-trips every valid project exactly', () => property(FAMILY, 'persistence round-trip', projectArb, project => {
    expect(deserializeProject(serializeProject(project))).toEqual(project)
  }, 200))

  it('rejects every corrupted or unsupported project with a clear error and never returns partial data', () => property(FAMILY, 'persistence rejects corruption', fc.tuple(projectArb, fc.constantFrom(...CORRUPTIONS), fc.integer()), ([project, kind, seed]) => {
    const text = corrupt(project, kind, seed)!
    expect(() => deserializeProject(text), kind).toThrow(/^Invalid SchemaGrid project/)
  }, 400))

  it('rejects arbitrary JSON and arbitrary text as a project', () => property(FAMILY, 'persistence rejects non-projects', fc.oneof(jsonDocument.map(value => JSON.stringify(value) ?? 'null'), fc.string({ maxLength: 200 })), text => {
    expect(() => deserializeProject(text)).toThrow(/^Invalid SchemaGrid project/)
  }, 300))

  it('treats prototype-like keys in project files as data', () => property(FAMILY, 'persistence prototype keys', fc.tuple(projectArb, fc.constantFrom('__proto__', 'constructor', 'prototype')), ([project, key]) => {
    const text = serializeProject(project).replace('"format":', `"${key}": {"polluted": true}, "format":`)
    try { deserializeProject(text) } catch (error) { expect((error as Error).message).toMatch(/^Invalid SchemaGrid project/) }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect((Object.prototype as unknown as Record<string, unknown>).polluted).toBeUndefined()
  }, 100))

  it('recovers valid preferences from any stored value', () => property(FAMILY, 'persistence preferences recovery', fc.oneof(fc.string(), jsonDocument.map(value => JSON.stringify(value) ?? ''), fc.record({ version: fc.constantFrom(1, 2, '1'), theme: fc.oneof(fc.constantFrom(...THEME_IDS), fc.string()), panels: fc.dictionary(fc.constantFrom('sourceWidth', 'inspectorWidth', 'sqlHeight', 'showSource', 'other'), fc.oneof(fc.double(), fc.boolean(), fc.string())) }).map(value => JSON.stringify(value))), raw => {
    const preferences = readPreferences({ getItem: key => key === 'schemagrid-preferences' ? raw : null })
    expect(preferences.version).toBe(1)
    expect(THEME_IDS).toContain(preferences.theme)
    for (const key of Object.keys(PANEL_LIMITS) as Array<keyof typeof PANEL_LIMITS>) { const [min, max] = PANEL_LIMITS[key]; expect(preferences.panels[key]).toBeGreaterThanOrEqual(min); expect(preferences.panels[key]).toBeLessThanOrEqual(max) }
    for (const key of ['showSource', 'showInspector', 'showSql'] as const) expect(typeof preferences.panels[key]).toBe('boolean')
  }, 300))
})

describe('Project persistence — targeted', () => {
  it('rejects an oversized project file before parsing it', () => {
    expect(() => deserializeProject(' '.repeat(MAX_PROJECT_IMPORT_BYTES + 1))).toThrow(/10 MB/)
  })
  it('survives unavailable storage by falling back to defaults', () => {
    expect(readPreferences({ getItem: () => { throw new Error('SecurityError') } }).version).toBe(1)
  })
})
