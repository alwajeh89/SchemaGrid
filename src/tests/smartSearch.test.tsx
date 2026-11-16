import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { buildSearchIndex, matchingRange, searchIndex } from '../features/erd-search/searchIndex'
import { highlightSearchTarget } from '../features/erd-search/targetHighlight'
import { useSearchIndex } from '../features/erd-search/useSearchIndex'
import { createEmptySchema, emptyProvenance, type DatabaseSchema } from '../models/schema'

function fixture(count = 4, columns = 3): DatabaseSchema {
  const schema = createEmptySchema()
  schema.tables = Array.from({ length: count }, (_, i) => ({
    id: `table-${i}`, name: ['users', 'user_profiles', 'المستخدمون', 'café_２０２６'][i] ?? `records_${i}`,
    columns: Array.from({ length: columns }, (_, j) => ({ id: `column-${i}-${j}`, name: ['id', 'email_address', 'الاسم'][j] ?? `field_${j}`, dataType: 'string', nullable: false, unique: false, primaryKey: j === 0, provenance: emptyProvenance() })),
    position: { x: i * 400, y: 0 }, indexes: [], provenance: emptyProvenance(),
  }))
  schema.relationships = [{ id: 'fk-1', name: 'profile_user', sourceTableId: 'table-1', sourceColumnId: 'column-1-0', targetTableId: 'table-0', targetColumnId: 'column-0-0', cardinality: 'one-to-many', provenance: emptyProvenance() }]
  return schema
}

describe('read-only smart ERD search', () => {
  const schema = fixture()
  const index = buildSearchIndex(schema)
  it('ranks exact, prefix and partial matches deterministically', () => {
    expect(searchIndex(index, 'users')[0].tableId).toBe('table-0')
    expect(searchIndex(index, 'USER').map(entry => entry.name)).toEqual(['users', 'user_profiles'])
    expect(searchIndex(index, 'profiles')[0].tableId).toBe('table-1')
    expect(searchIndex(index, 'user profiles')[0].name).toBe('user_profiles')
    expect(searchIndex(index, 'user')).toEqual(searchIndex(index, 'user'))
  })
  it('supports Arabic, compatibility Unicode, underscores and numbers', () => {
    expect(searchIndex(index, 'مستخدم')[0].name).toBe('المستخدمون')
    expect(searchIndex(index, 'الاسم')).toHaveLength(4)
    expect(searchIndex(index, 'CAFÉ_2026')[0].name).toBe('café_２０２６')
    expect(searchIndex(index, 'email address')).toHaveLength(4)
  })
  it('keeps duplicate column names in their exact parent table with PK/FK metadata', () => {
    const entries = searchIndex(index, 'id')
    expect(new Set(entries.map(entry => entry.id)).size).toBe(4)
    expect(entries[1]).toMatchObject({ tableId: 'table-1', columnId: 'column-1-0', primaryKey: true, foreignKey: true })
    expect(entries[0].foreignKey).toBe(false)
  })
  it('resolves qualified names and a table qualifier with an empty field', () => {
    expect(searchIndex(index, 'USERS.email')).toMatchObject([{ tableId: 'table-0', columnId: 'column-0-1' }])
    expect(searchIndex(index, 'user_profiles.')).toHaveLength(3)
    expect(searchIndex(index, '.email')).toHaveLength(0)
  })
  it('handles empty input, empty schemas and no results', () => {
    expect(searchIndex(index, '   ')).toEqual([])
    expect(searchIndex(index, 'missing')).toEqual([])
    expect(searchIndex(buildSearchIndex(createEmptySchema()), 'id')).toEqual([])
  })
  it('highlights the matching original Unicode substring', () => {
    expect(matchingRange('café_２０２６', '2026')).toEqual([5, 9])
    expect(matchingRange('user__profiles', 'user profiles')).toEqual([0, 14])
    expect(matchingRange('المستخدمون', 'مستخدم')).toEqual([2, 8])
    expect(matchingRange('users', 'missing')).toBeUndefined()
  })
  it('does not mutate the schema, its positions or serialization', () => {
    const before = JSON.stringify(schema)
    searchIndex(buildSearchIndex(schema), 'email')
    expect(JSON.stringify(schema)).toBe(before)
  })
  it('reuses the same index after viewport updates, layout and dragging', () => {
    const original = fixture()
    const { result, rerender } = renderHook(({ schema }) => useSearchIndex(schema), { initialProps: { schema: original } })
    const first = result.current
    rerender({ schema: { ...original, tables: original.tables.map(table => ({ ...table, position: { x: 999, y: 888 } })) } })
    expect(result.current).toBe(first)
    const renamed = structuredClone(original)
    renamed.tables[0].name = 'customers'
    rerender({ schema: renamed })
    expect(result.current).not.toBe(first)
    expect(searchIndex(result.current, 'customers')[0].tableId).toBe('table-0')
  })
  it('updates after column edits and table deletion', () => {
    const original = fixture()
    const { result, rerender } = renderHook(({ schema }) => useSearchIndex(schema), { initialProps: { schema: original } })
    const edited = structuredClone(original)
    edited.tables[0].columns[1].name = 'work_email'
    rerender({ schema: edited })
    expect(searchIndex(result.current, 'work_email')[0].columnId).toBe('column-0-1')
    rerender({ schema: { ...edited, tables: edited.tables.slice(1) } })
    expect(searchIndex(result.current, 'work_email')).toEqual([])
  })
  it('handles 200 tables and 10,000 columns with bounded search latency', () => {
    const large = fixture(200, 50)
    const start = performance.now()
    const largeIndex = buildSearchIndex(large)
    const indexingMs = performance.now() - start
    const searchStart = performance.now()
    for (let i = 0; i < 30; i++) expect(searchIndex(largeIndex, 'field_49')).toHaveLength(200)
    const searchMs = (performance.now() - searchStart) / 30
    console.info('SMART SEARCH BENCHMARK', { tables: 200, columns: 10000, indexingMs: +indexingMs.toFixed(2), averageQueryMs: +searchMs.toFixed(2) })
    expect(indexingMs).toBeLessThan(1500)
    expect(searchMs).toBeLessThan(100)
  })
  it('targets exactly one table/row, safely clears highlights, and tolerates deleted nodes', () => {
    const root = document.createElement('div')
    root.innerHTML = '<div data-table-id="table-0"><div data-column-id="column-0-1"></div></div><div data-table-id="table-1"><div data-column-id="column-1-1"></div></div>'
    const clear = highlightSearchTarget(root, searchIndex(index, 'users.email')[0])
    expect(root.querySelectorAll('[data-search-target]')).toHaveLength(2)
    expect(root.querySelector('[data-column-id="column-0-1"]')).toHaveAttribute('data-search-target', 'true')
    clear(); clear()
    expect(root.querySelectorAll('[data-search-target]')).toHaveLength(0)
    root.replaceChildren()
    expect(() => highlightSearchTarget(root, index[0])()).not.toThrow()
  })
  it('cleans up a highlight timer without leaving schema state', () => {
    vi.useFakeTimers()
    const root = document.createElement('div')
    root.innerHTML = '<div data-table-id="table-0"></div>'
    const clear = highlightSearchTarget(root, index[0])
    setTimeout(clear, 4000); vi.advanceTimersByTime(4000)
    expect(root.querySelector('[data-search-target]')).toBeNull()
    vi.useRealTimers()
  })
})
