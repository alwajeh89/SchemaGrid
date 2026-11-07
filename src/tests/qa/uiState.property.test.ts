// @vitest-environment jsdom
import fc from 'fast-check'
import { beforeEach, describe, expect, it } from 'vitest'
import { deserializeProject, serializeProject } from '../../features/project-manager/persistence'
import { addColumn, addTable, deleteTable } from '../../features/schema-inspector/operations'
import { THEME_IDS } from '../../lib/themes'
import type { DatabaseSchema } from '../../models/schema'
import { useAppStore } from '../../stores/useAppStore'
import { PANEL_LIMITS, usePreferences } from '../../stores/usePreferences'
import { buildSchema, jsonDocument } from './generators'
import { property } from './harness'

const FAMILY = 'UI state and workflows'
const action = fc.record({ kind: fc.constantFrom('edit', 'undo', 'redo', 'snapshot', 'select-table', 'select-relationship', 'dialect', 'diagram', 'replace-silent'), pick: fc.nat(), flag: fc.boolean() })
beforeEach(() => { useAppStore.getState().newProject(); useAppStore.setState({ schema: buildSchema(1), past: [], future: [], snapshots: [] }) })

describe('UI state — generated', () => {
  it('keeps undo/redo, selection and saved projects consistent through random action sequences', () => property(FAMILY, 'store history model', fc.tuple(fc.integer(), fc.array(action, { minLength: 3, maxLength: 30 })), ([seed, actions]) => {
    useAppStore.setState({ schema: buildSchema(seed, { maxTables: 4 }), past: [], future: [], snapshots: [], selectedTableId: undefined, selectedRelationshipId: undefined })
    // Model: a list of states and a cursor, bounded to the store's 40-step history.
    let states: DatabaseSchema[] = [useAppStore.getState().schema], cursor = 0
    for (const { kind, pick, flag } of actions) {
      const store = useAppStore.getState(), schema = store.schema
      switch (kind) {
        case 'edit': {
          let next: DatabaseSchema
          try { next = flag || schema.tables.length < 2 ? addColumn(addTable(schema, `t_${pick}_${states.length}`), schema.tables[0].id, { name: `c_${pick}` }) : deleteTable(schema, schema.tables[pick % schema.tables.length].id) } catch { break }
          store.replaceSchema(next)
          states = [...states.slice(0, cursor + 1), next]; cursor = states.length - 1
          if (states.length > 41) { states = states.slice(-41); cursor = states.length - 1 }
          break
        }
        case 'undo': store.undo(); if (cursor > 0) cursor--; break
        case 'redo': store.redo(); if (cursor < states.length - 1) cursor++; break
        case 'snapshot': store.snapshot(); break
        case 'select-table': store.selectTable(schema.tables[pick % schema.tables.length]?.id); break
        case 'select-relationship': store.selectRelationship(schema.relationships[pick % Math.max(1, schema.relationships.length)]?.id); break
        case 'dialect': store.setDialect(flag ? 'mysql' : 'postgresql'); break
        case 'diagram': store.setDiagram({ relationshipLabels: flag, nodeSpacing: 40 + pick % 160 }); break
        case 'replace-silent': store.replaceSchema({ ...schema, tables: schema.tables.map(table => ({ ...table, position: { x: table.position.x + 1, y: table.position.y } })) }, false); states[cursor] = useAppStore.getState().schema; break
      }
      const state = useAppStore.getState()
      expect(state.schema).toBe(states[cursor])
      expect(state.past.length).toBeLessThanOrEqual(40)
      if (state.selectedTableId) expect(state.schema.tables.some(table => table.id === state.selectedTableId)).toBe(true)
      if (state.selectedRelationshipId) expect(state.schema.relationships.some(relationship => relationship.id === state.selectedRelationshipId)).toBe(true)
      expect(state.snapshots.length).toBeLessThanOrEqual(100)
    }
    const project = useAppStore.getState().toProject()
    expect(deserializeProject(serializeProject(project)).schema).toEqual(useAppStore.getState().schema)
  }, 300))

  it('never changes project state when themes or panels change', () => property(FAMILY, 'theme and panel changes are isolated', fc.array(fc.oneof(fc.constantFrom(...THEME_IDS).map(theme => ({ theme })), fc.record({ sourceWidth: fc.oneof(fc.double(), fc.constant(Number.NaN), fc.constant(Infinity)), sqlHeight: fc.double(), showSql: fc.boolean() })), { minLength: 1, maxLength: 12 }), changes => {
    const before = useAppStore.getState(), references = [before.schema, before.diagram, before.past, before.snapshots, before.jsonInput]
    for (const change of changes) {
      if ('theme' in change) usePreferences.getState().setTheme(change.theme)
      else usePreferences.getState().setPanels(change)
      const preferences = usePreferences.getState()
      expect(THEME_IDS).toContain(preferences.theme)
      for (const key of Object.keys(PANEL_LIMITS) as Array<keyof typeof PANEL_LIMITS>) { expect(preferences.panels[key]).toBeGreaterThanOrEqual(PANEL_LIMITS[key][0]); expect(preferences.panels[key]).toBeLessThanOrEqual(PANEL_LIMITS[key][1]) }
    }
    const after = useAppStore.getState()
    expect([after.schema, after.diagram, after.past, after.snapshots, after.jsonInput]).toEqual(references)
    references.forEach((reference, index) => expect([after.schema, after.diagram, after.past, after.snapshots, after.jsonInput][index]).toBe(reference))
  }, 200))

  it('rejects invalid JSON input without touching the current schema or history', () => property(FAMILY, 'generate rejects invalid json', fc.string({ maxLength: 60 }).filter(text => { try { JSON.parse(text); return false } catch { return true } }), text => {
    const before = useAppStore.getState(), schema = before.schema, past = before.past
    before.setJsonInput(text); before.generate()
    const after = useAppStore.getState()
    expect(after.schema).toBe(schema); expect(after.past).toBe(past)
    expect(after.notice?.kind).toBe('error')
  }, 150))

  it('generates a schema from valid JSON and records it in history', () => property(FAMILY, 'generate from valid json', jsonDocument.filter(value => value !== undefined), value => {
    const before = useAppStore.getState(), schema = before.schema
    before.setJsonInput(JSON.stringify(value)); before.generate()
    const after = useAppStore.getState()
    expect(after.schema).not.toBe(schema); expect(after.past.at(-1)).toEqual(schema); expect(after.future).toEqual([])
    expect(['success', 'info']).toContain(after.notice?.kind)
    useAppStore.setState({ layoutPending: false })
  }, 60))
})
