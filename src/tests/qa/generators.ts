import fc from 'fast-check'
import { type Column, type DataType, type DatabaseSchema, type Relationship, type Table, emptyProvenance } from '../../models/schema'
import { TABLE_HEADER_HEIGHT, TABLE_NODE_WIDTH, TABLE_ROW_HEIGHT } from '../../features/erd-editor/layout'
import { prng } from './harness'

// ---------------------------------------------------------------------------------------------
// JSON documents
// ---------------------------------------------------------------------------------------------
export const RESERVED_WORDS = ['select', 'from', 'where', 'order', 'group', 'user', 'table', 'index', 'key', 'primary', 'constraint', 'default', 'check', 'references', 'limit', 'column', 'values', 'desc', 'grant', 'all'] as const
const awkwardKeys = ['id', 'userId', 'user_id', 'User-Id', 'USER ID', 'created_at', 'orderId', 'order_id', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '名前', 'città', 'emoji😀', 'a b', 'a.b', '$ref', '', ' ', '"quoted"', '`tick`', "o'brien", '<script>alert(1)</script>', 'x'.repeat(90), '9lives', '___', 'Ünïcödé']
export const jsonKey = fc.oneof(
  { weight: 8, arbitrary: fc.stringMatching(/^[a-z][a-z0-9_]{0,10}$/) },
  { weight: 2, arbitrary: fc.constantFrom(...RESERVED_WORDS) },
  { weight: 3, arbitrary: fc.constantFrom(...awkwardKeys) },
  { weight: 1, arbitrary: fc.string({ maxLength: 10 }) },
)
export const jsonScalar = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: -1000, max: 100000 }) },
  { weight: 1, arbitrary: fc.constantFrom(2147483647, 2147483648, -2147483648, -2147483649, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 1e21, 0, -0) },
  { weight: 2, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e9, max: 1e9 }) },
  { weight: 2, arbitrary: fc.boolean() },
  { weight: 2, arbitrary: fc.constant(null) },
  { weight: 4, arbitrary: fc.string({ maxLength: 16 }) },
  { weight: 1, arbitrary: fc.constantFrom('2024-02-29', '1999-12-31', '2024-01-01T10:00:00Z', '2024-01-01 10:00', 'not a date', '', ' ', 'x'.repeat(300), '<b>html</b>', "Robert'); DROP TABLE students;--") },
)
const entriesToObject = (entries: Array<[string, unknown]>) => Object.fromEntries(entries) as Record<string, unknown>
export const jsonDocument: fc.Arbitrary<unknown> = fc.letrec<{ value: unknown; object: Record<string, unknown>; array: unknown[] }>(tie => ({
  value: fc.oneof({ depthSize: 'small', maxDepth: 4, depthIdentifier: 'json' }, jsonScalar, tie('object'), tie('array')),
  object: fc.uniqueArray(fc.tuple(jsonKey, tie('value')), { maxLength: 6, selector: entry => entry[0] }).map(entriesToObject),
  array: fc.array(tie('value'), { maxLength: 4 }),
})).value

/** Realistic record collections: one key set, per-key value kinds, optional keys, repeated nested entities. */
type Kind = 'int' | 'string' | 'bool' | 'decimal' | 'date' | 'datetime' | 'null' | 'mixed' | 'object' | 'objects' | 'strings' | 'empty-array'
export const recordCollection = fc.record({
  keys: fc.uniqueArray(jsonKey, { minLength: 1, maxLength: 7 }),
  kinds: fc.array(fc.constantFrom<Kind>('int', 'string', 'bool', 'decimal', 'date', 'datetime', 'null', 'mixed', 'object', 'objects', 'strings', 'empty-array'), { minLength: 7, maxLength: 7 }),
  count: fc.integer({ min: 1, max: 5 }),
  seed: fc.integer(),
  idStyle: fc.constantFrom('int', 'int', 'string', 'mixed', 'duplicate', 'none'),
}).map(({ keys, kinds, count, seed, idStyle }) => {
  const random = prng(seed)
  const value = (kind: Kind, index: number): unknown => {
    switch (kind) {
      case 'int': return random.chance(.2) ? random.pick([2147483647, 2147483648, -2147483648, -2147483649, Number.MAX_SAFE_INTEGER]) : random.int(-5, 5000)
      case 'string': return `s${random.int(0, 99)}`
      case 'bool': return random.chance(.5)
      case 'decimal': return random.int(0, 999) / 7
      case 'date': return `2024-0${random.int(1, 9)}-1${random.int(0, 9)}`
      case 'datetime': return `2024-03-1${random.int(0, 9)}T0${random.int(0, 9)}:30:00Z`
      case 'null': return null
      case 'mixed': return random.pick([1, 'a', true, null])
      case 'object': return { code: `c${index}`, amount: random.int(1, 9) }
      case 'objects': return Array.from({ length: random.int(0, 3) }, (_, item) => ({ sku: `k${item}`, qty: random.int(1, 4) }))
      case 'strings': return Array.from({ length: random.int(1, 3) }, () => `t${random.int(0, 9)}`)
      case 'empty-array': return []
    }
  }
  return Array.from({ length: count }, (_, index) => entriesToObject([
    ...(idStyle === 'none' ? [] : [['id', idStyle === 'int' ? index + 1 : idStyle === 'string' ? `u${index}` : idStyle === 'duplicate' ? 7 : index % 2 ? `u${index}` : index] as [string, unknown]]),
    ...keys.filter(key => key !== 'id').flatMap((key, position): Array<[string, unknown]> => random.chance(.15) ? [] : [[key, value(kinds[position % kinds.length], index)]]),
  ]))
})

// ---------------------------------------------------------------------------------------------
// Canonical schemas (as the editor would hold them)
// ---------------------------------------------------------------------------------------------
export const DATA_TYPES: DataType[] = ['string', 'text', 'integer', 'bigint', 'decimal', 'boolean', 'date', 'datetime', 'json']
const tableNames = ['Users', 'Products', 'users_archive', 'orders', 'order_items', 'products', 'organization', 'audit_events', 'select', 'user', 'group', 'Order Lines', 'naïve_table', 'quote"name', 'tick`name', "o'brien", 't'.repeat(70), 'é'.repeat(40), 'data', 'events_2024']
const columnNames = ['id', 'name', 'created_at', 'amount', 'status', 'order', 'from', 'description', 'quote"col', 'tick`col', 'c'.repeat(70), 'ünïcode', 'value', 'payload', 'flag']
const SAFE_DEFAULTS: Partial<Record<DataType, string[]>> = { integer: ['0', '42'], bigint: ['0'], decimal: ['0', '1.5'], boolean: ['TRUE', 'FALSE'], string: ["'pending'", "'it''s'"], text: ["''"] }

export interface SchemaOptions { maxTables?: number; maxColumns?: number; invalidRelationships?: boolean; defaults?: boolean; awkwardNames?: boolean }
/** Builds a valid canonical schema (unique ids/names) with optional deliberately invalid relationships. */
export function buildSchema(seed: number, options: SchemaOptions = {}): DatabaseSchema {
  const random = prng(seed), maxTables = options.maxTables ?? 8, maxColumns = options.maxColumns ?? 7
  const used = new Set<string>(), tables: Table[] = []
  const count = random.int(1, maxTables)
  for (let index = 0; index < count; index++) {
    let name = options.awkwardNames === false ? `table_${index}` : random.chance(.6) ? random.pick(tableNames) : `table_${index}`
    while (used.has(name.toLowerCase())) name = `${name}_${index}`
    used.add(name.toLowerCase())
    const columns: Column[] = [], usedColumns = new Set<string>()
    const pkType = random.pick<DataType>(['bigint', 'integer', 'string', 'bigint'])
    const pkCount = random.chance(.08) ? 0 : random.chance(.1) ? 2 : 1
    const columnCount = Math.max(pkCount, random.int(1, maxColumns))
    for (let column = 0; column < columnCount; column++) {
      let columnName = column === 0 && pkCount ? 'id' : options.awkwardNames === false ? `col_${column}` : random.chance(.5) ? random.pick(columnNames) : `col_${column}`
      while (usedColumns.has(columnName.toLowerCase())) columnName = `${columnName}_${column}`
      usedColumns.add(columnName.toLowerCase())
      const primaryKey = column < pkCount
      const dataType = primaryKey ? pkType : random.pick(DATA_TYPES)
      const defaults = options.defaults && !primaryKey ? SAFE_DEFAULTS[dataType] : undefined
      columns.push({ id: `c_${seed}_${index}_${column}`, name: columnName, dataType, nullable: primaryKey ? false : random.chance(.5), unique: primaryKey || random.chance(.15), primaryKey, defaultValue: defaults && random.chance(.3) ? random.pick(defaults) : undefined, provenance: emptyProvenance() })
    }
    tables.push({ id: `t_${seed}_${index}`, name, columns, indexes: [], position: { x: (index % 4) * (TABLE_NODE_WIDTH + 120), y: Math.floor(index / 4) * 420 }, provenance: emptyProvenance() })
  }
  const relationships: Relationship[] = []
  const usedRelationshipNames = new Set<string>()
  const relationshipCount = random.int(0, Math.min(12, tables.length * 2))
  for (let index = 0; index < relationshipCount; index++) {
    const source = random.pick(tables), target = random.pick(tables)
    const targetColumn = target.columns.find(column => column.primaryKey) ?? random.pick(target.columns)
    const sourceColumn = random.pick(source.columns)
    const valid = sourceColumn.dataType === targetColumn.dataType && (targetColumn.primaryKey || targetColumn.unique) && sourceColumn.id !== targetColumn.id
    if (!valid && !options.invalidRelationships) continue
    let name = `fk_${source.name}_${target.name}`.slice(0, 90)
    while (usedRelationshipNames.has(name)) name = `${name}_${index}`
    usedRelationshipNames.add(name)
    relationships.push({ id: `r_${seed}_${index}`, name, sourceTableId: source.id, sourceColumnId: sourceColumn.id, targetTableId: target.id, targetColumnId: targetColumn.id, cardinality: random.pick(['one-to-many', 'one-to-one', 'one-to-many', 'many-to-many'] as const), provenance: emptyProvenance() })
  }
  for (const table of tables) if (table.columns.length > 1 && random.chance(.25)) table.indexes.push({ id: `i_${table.id}`, name: `idx_${table.name}`.slice(0, 80), columnIds: [table.columns[1].id], unique: random.chance(.3) })
  const now = '2026-10-22T00:00:00.000Z'
  return { version: 1, id: `schema_${seed}`, name: `Generated ${seed}`, tables, relationships, warnings: [], metadata: { createdAt: now, updatedAt: now, sourceHash: String(seed) } }
}
export const schemaArb = (options: SchemaOptions = {}) => fc.integer().map(seed => buildSchema(seed, options))

// ---------------------------------------------------------------------------------------------
// ERD graphs: topology, size, variable heights, long names
// ---------------------------------------------------------------------------------------------
export type Topology = 'chain' | 'star' | 'hub' | 'tree' | 'dag' | 'cycle' | 'disconnected' | 'junction' | 'dense' | 'multi-fk' | 'self'
export const TOPOLOGIES: Topology[] = ['chain', 'star', 'hub', 'tree', 'dag', 'cycle', 'disconnected', 'junction', 'dense', 'multi-fk', 'self']
export interface GraphSpec { topology: Topology; size: number; seed: number }
/** Builds an ERD with a valid FK model; positions are a simple grid (layout tests replace them). */
export function buildGraph({ topology, size, seed }: GraphSpec): DatabaseSchema {
  const random = prng(seed), count = Math.max(1, size)
  const tables: Table[] = Array.from({ length: count }, (_, index) => {
    const columnCount = random.int(2, 9), long = random.chance(.1)
    return {
      id: `g${index}`, name: long ? `table_with_a_rather_long_descriptive_name_${index}` : `entity_${index}`, indexes: [], provenance: emptyProvenance(),
      position: { x: (index % Math.ceil(Math.sqrt(count))) * (TABLE_NODE_WIDTH + 140), y: Math.floor(index / Math.ceil(Math.sqrt(count))) * 460 },
      columns: Array.from({ length: columnCount + 3 }, (_, column) => ({ id: `g${index}_c${column}`, name: column === 0 ? 'id' : `fk_or_field_${column}`, dataType: 'bigint' as DataType, nullable: column > 0 && random.chance(.4), unique: column === 0 || random.chance(.05), primaryKey: column === 0, provenance: emptyProvenance() })),
    }
  })
  const relationships: Relationship[] = []
  const nextColumn = new Map(tables.map(table => [table.id, 1]))
  const link = (source: number, target: number) => {
    const table = tables[source], column = nextColumn.get(table.id)!
    if (column >= table.columns.length) return
    nextColumn.set(table.id, column + 1)
    relationships.push({ id: `e${relationships.length}`, name: `fk_${source}_${target}_${relationships.length}`, sourceTableId: table.id, sourceColumnId: table.columns[column].id, targetTableId: tables[target].id, targetColumnId: tables[target].columns[0].id, cardinality: table.columns[column].unique ? 'one-to-one' : 'one-to-many', provenance: emptyProvenance() })
  }
  for (let index = 1; index < count; index++) switch (topology) {
    case 'chain': link(index, index - 1); break
    case 'star': link(index, 0); break
    case 'hub': link(index, 0); if (index % 3 === 0) link(index, Math.max(0, index - 1)); break
    case 'tree': link(index, Math.floor((index - 1) / 2)); break
    case 'dag': link(index, random.int(0, index - 1)); if (index > 2 && random.chance(.4)) link(index, random.int(0, index - 1)); break
    case 'cycle': link(index, index - 1); if (index === count - 1) link(0, index); break
    case 'disconnected': if (index % 4 !== 0) link(index, index - 1); break
    case 'junction': if (index >= 2 && index % 3 === 2) { link(index, index - 1); link(index, index - 2) } break
    case 'dense': for (let other = 0; other < index; other++) if (random.chance(Math.min(.6, 3 / index))) link(index, other); break
    case 'multi-fk': link(index, 0); link(index, Math.max(0, index - 1)); link(index, 0); break
    case 'self': link(index, index - 1); if (random.chance(.3)) link(index, index); break
  }
  if (topology === 'self' && count === 1) link(0, 0)
  const now = '2026-10-22T00:00:00.000Z'
  return { version: 1, id: `graph_${topology}_${count}_${seed}`, name: `${topology} ${count}`, tables, relationships, warnings: [], metadata: { createdAt: now, updatedAt: now, sourceHash: String(seed) } }
}
/** Centered y of a column's row (field-level anchor). */
export const rowCenter = (table: Table, columnId: string) => table.position.y + TABLE_HEADER_HEIGHT + (table.columns.findIndex(column => column.id === columnId) + .5) * TABLE_ROW_HEIGHT
