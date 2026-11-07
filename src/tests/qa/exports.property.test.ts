// @vitest-environment jsdom
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createDiagramSvg, diagramBounds, lowerResolutionPlan, pngPlan, PNG_MAX_DIMENSION, PNG_MAX_PIXELS, PNG_MEMORY_BUDGET } from '../../features/erd-editor/exportDiagram'
import { prepareSchemaRouting } from '../../features/erd-editor/routing'
import { THEMES, THEME_IDS } from '../../lib/themes'
import type { DatabaseSchema } from '../../models/schema'
import { TOPOLOGIES, type Topology, buildGraph } from './generators'
import { asyncProperty, property } from './harness'

const FAMILY = 'Import and export'
const routingOf = (schema: DatabaseSchema) => prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml')
const HOSTILE = ['<script>alert(1)</script>', 'a & b', '"quoted"', "it's", ']]>', '<!--x-->', '&amp;', 'x'.repeat(200), '名前', '‮evil']

describe('Exports — generated', () => {
  it('exports valid, complete SVG for arbitrary diagrams and every theme', () => asyncProperty(FAMILY, 'export svg valid and complete', fc.record({ topology: fc.constantFrom<Topology>(...TOPOLOGIES), size: fc.integer({ min: 1, max: 18 }), seed: fc.integer(), theme: fc.constantFrom(...THEME_IDS), labels: fc.boolean() }), async ({ topology, size, seed, theme, labels }) => {
    const schema = buildGraph({ topology, size, seed }), routing = routingOf(schema)
    const { svg, bounds, commands } = await createDiagramSvg({ schema, routing, theme, dark: THEMES[theme].dark, relationshipLabels: labels })
    const document = parse(svg)
    expect(document.querySelector('parsererror')).toBeNull()
    expect(svg).not.toMatch(/NaN|undefined|Infinity/)
    expect(document.querySelectorAll('[data-table-id]')).toHaveLength(schema.tables.length)
    expect(document.querySelectorAll('[data-relationship-id]')).toHaveLength(schema.relationships.length)
    expect(document.querySelectorAll('[data-column-id]')).toHaveLength(schema.tables.reduce((sum, table) => sum + table.columns.length, 0))
    expect(document.querySelectorAll('foreignObject, image, script')).toHaveLength(0)
    expect(document.documentElement.getAttribute('data-relationship-count')).toBe(String(schema.relationships.length))
    for (const group of document.querySelectorAll('[data-relationship-id]')) expect(group.querySelector('[data-route]')!.getAttribute('d')).toMatch(/^M/)
    // Nothing is cropped: every table and route point lies inside the exported viewBox.
    for (const table of schema.tables) { expect(table.position.x).toBeGreaterThanOrEqual(bounds.x); expect(table.position.y).toBeGreaterThanOrEqual(bounds.y); expect(table.position.x + 304).toBeLessThanOrEqual(bounds.x + bounds.width) }
    for (const route of routing.routes.values()) for (const point of route.points) { expect(point.x).toBeGreaterThanOrEqual(bounds.x); expect(point.x).toBeLessThanOrEqual(bounds.x + bounds.width); expect(point.y).toBeGreaterThanOrEqual(bounds.y); expect(point.y).toBeLessThanOrEqual(bounds.y + bounds.height) }
    expect(svg).toContain(THEMES[theme].palette.bg)
    expect(commands[0]).toMatchObject({ kind: 'rect', fill: THEMES[theme].palette.bg })
  }, 300))

  it('escapes untrusted table and column names in SVG', () => asyncProperty(FAMILY, 'export svg escapes untrusted names', fc.tuple(fc.constantFrom(...HOSTILE), fc.constantFrom(...HOSTILE), fc.integer()), async ([tableName, columnName, seed]) => {
    const schema = buildGraph({ topology: 'chain', size: 2, seed })
    schema.tables[0].name = tableName; schema.tables[1].columns[2].name = columnName
    const document = parse((await createDiagramSvg({ schema, routing: routingOf(schema), dark: false, relationshipLabels: true })).svg)
    expect(document.querySelector('parsererror')).toBeNull()
    expect(document.querySelectorAll('script')).toHaveLength(0)
    expect(document.querySelector('[data-table-id="g0"]')!.getAttribute('data-table-name')).toBe(tableName)
    expect([...document.querySelectorAll('[data-table-id="g1"] text')].some(node => node.textContent === columnName)).toBe(true)
  }, 150))

  it('plans PNG output within every limit and always offers a safe lower resolution', () => property(FAMILY, 'export png plan limits', fc.record({ width: fc.integer({ min: 1, max: 900_000 }), height: fc.integer({ min: 1, max: 900_000 }), scale: fc.double({ min: .01, max: 2, noNaN: true }) }), ({ width, height, scale }) => {
    const bounds = { x: 0, y: 0, width, height }, plan = pngPlan(bounds, scale)
    expect(plan.width).toBe(Math.ceil(width * scale)); expect(plan.height).toBe(Math.ceil(height * scale))
    expect(plan.safe).toBe(plan.width <= PNG_MAX_DIMENSION && plan.height <= PNG_MAX_DIMENSION && plan.width * plan.height <= PNG_MAX_PIXELS && plan.estimatedBytes <= PNG_MEMORY_BUDGET)
    const lower = lowerResolutionPlan(bounds)
    if (lower.scale > 0) { expect(lower.width).toBeLessThanOrEqual(PNG_MAX_DIMENSION); expect(lower.height).toBeLessThanOrEqual(PNG_MAX_DIMENSION); expect(lower.width * lower.height).toBeLessThanOrEqual(PNG_MAX_PIXELS) }
    expect(() => pngPlan(bounds, 0)).toThrow(); expect(() => pngPlan(bounds, 2.5)).toThrow()
  }, 300))

  it('refuses to export a diagram with an unroutable relationship instead of exporting it incomplete', () => property(FAMILY, 'export refuses incomplete diagrams', fc.integer(), seed => {
    const schema = buildGraph({ topology: 'chain', size: 3, seed }), routing = routingOf(schema)
    const broken = { ...routing, routes: new Map([...routing.routes].map(([id, route], index) => [id, index === 0 ? { ...route, blocked: true, points: [] } : route])) }
    expect(() => diagramBounds({ schema, routing: broken, dark: false, relationshipLabels: true })).toThrow(/no valid route/)
  }, 50))
})
