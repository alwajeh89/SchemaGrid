import type { DatabaseSchema } from '../../models/schema'

export interface SearchEntry {
  id: string
  kind: 'table' | 'column'
  tableId: string
  tableName: string
  columnId?: string
  name: string
  dataType?: string
  primaryKey?: boolean
  foreignKey?: boolean
  term: string
  tableTerm: string
}

export const normalizeIdentifier = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s_-]+/gu, ' ').trim()

/** A read-only projection: never attaches search data to schema objects. */
export function buildSearchIndex(schema: DatabaseSchema): SearchEntry[] {
  const foreignKeys = new Set(schema.relationships.map(edge => `${edge.sourceTableId}\0${edge.sourceColumnId}`))
  return schema.tables.flatMap(table => {
    const tableTerm = normalizeIdentifier(table.name)
    return [
      { id: JSON.stringify([table.id]), kind: 'table' as const, tableId: table.id, tableName: table.name, name: table.name, term: tableTerm, tableTerm },
      ...table.columns.map(column => ({
        id: JSON.stringify([table.id, column.id]), kind: 'column' as const, tableId: table.id, tableName: table.name,
        columnId: column.id, name: column.name, dataType: column.dataType, primaryKey: column.primaryKey,
        foreignKey: foreignKeys.has(`${table.id}\0${column.id}`), term: normalizeIdentifier(column.name), tableTerm,
      })),
    ]
  })
}

const rank = (term: string, query: string) => term === query ? 0 : term.startsWith(query) ? 1 : term.includes(query) ? 2 : -1

export function searchIndex(index: readonly SearchEntry[], input: string): SearchEntry[] {
  const query = normalizeIdentifier(input)
  if (!query) return []
  const dot = query.lastIndexOf('.')
  const tableQuery = dot >= 0 ? query.slice(0, dot).trim() : ''
  const fieldQuery = dot >= 0 ? query.slice(dot + 1).trim() : query
  const matches: Array<{ entry: SearchEntry; score: number; order: number }> = []
  index.forEach((entry, order) => {
    if (dot >= 0 && (entry.kind !== 'column' || !tableQuery || rank(entry.tableTerm, tableQuery) < 0)) return
    const score = fieldQuery ? rank(entry.term, fieldQuery) : 0
    if (score >= 0) matches.push({ entry, score: score + (dot >= 0 ? rank(entry.tableTerm, tableQuery) * 3 : 0), order })
  })
  return matches.sort((a, b) => a.score - b.score || a.order - b.order).map(item => item.entry)
}

/** Original-string offsets, including compatibility Unicode and separator normalization. */
export function matchingRange(value: string, input: string): [number, number] | undefined {
  const query = normalizeIdentifier(input)
  if (!query) return undefined
  let normalized = ''
  const offsets: Array<[number, number]> = []
  let offset = 0
  for (const character of value) {
    const part = character.normalize('NFKC').toLowerCase().replace(/[\s_-]/gu, ' ')
    for (const unit of part) {
      if (unit === ' ' && normalized.endsWith(' ')) { offsets[offsets.length - 1][1] = offset + character.length; continue }
      normalized += unit
      for (let i = 0; i < unit.length; i++) offsets.push([offset, offset + character.length])
    }
    offset += character.length
  }
  const start = normalized.indexOf(query)
  return start < 0 ? undefined : [offsets[start][0], offsets[start + query.length - 1][1]]
}
