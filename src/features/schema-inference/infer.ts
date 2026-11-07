import { Column, DataType, DatabaseSchema, Provenance, Relationship, Table, makeId } from '../../models/schema'

type JsonRecord = Record<string, unknown>
const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value)
export const normalizeName = (value: string): string => value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'unnamed'
const singular = (value: string) => value.endsWith('ies') ? `${value.slice(0, -3)}y` : value.endsWith('ses') ? value.slice(0, -2) : value.endsWith('s') && !value.endsWith('ss') ? value.slice(0, -1) : value
const hashText = (text: string) => { let h = 0; for (const c of text) h = Math.imul(31, h) + c.charCodeAt(0) | 0; return Math.abs(h).toString(36) }
const MAX_NESTING_DEPTH = 32
type ValueKind = 'scalar' | 'object' | 'array'
const valueKind = (value: unknown): ValueKind => isRecord(value) ? 'object' : Array.isArray(value) ? 'array' : 'scalar'

const provenance = (jsonPath: string, ruleId: string, reason: string, explanation: string, confidence: Provenance['confidence'], warnings: string[] = [], alternatives: string[] = []): Provenance => ({
  jsonPath, ruleId, reason, explanation, confidence, warnings, alternatives, confirmed: false,
})

function primitiveType(values: unknown[]): { type: DataType; warnings: string[] } {
  const present = values.filter(v => v !== null && v !== undefined)
  if (!present.length) return { type: 'string', warnings: ['Only null or missing values were observed; string is used as a safe fallback.'] }
  const types = new Set(present.map(v => typeof v))
  if (types.size > 1) return { type: 'json', warnings: [`Mixed primitive types (${[...types].join(', ')}) were preserved as JSON.`] }
  const sample = present[0]
  if (typeof sample === 'boolean') return { type: 'boolean', warnings: [] }
  if (typeof sample === 'number') {
    if (present.some(v => typeof v === 'number' && !Number.isFinite(v))) return { type: 'json', warnings: ['A non-finite number was observed and cannot be represented by standard JSON or portable SQL numeric types.'] }
    if (present.some(v => typeof v === 'number' && !Number.isInteger(v))) return { type: 'decimal', warnings: [] }
    if (present.some(v => typeof v === 'number' && !Number.isSafeInteger(v))) return { type: 'bigint', warnings: ['An integer exceeds JavaScript’s safe integer range. Precision may already have been lost while parsing JSON; encode exact large integers as strings.'] }
    if (present.some(v => typeof v === 'number' && (v > 2147483647 || v < -2147483648))) return { type: 'bigint', warnings: [] }
    return { type: 'integer', warnings: [] }
  }
  if (typeof sample === 'string') {
    const strings = present as string[]
    if (strings.every(v => /^\d{4}-\d{2}-\d{2}$/.test(v))) return { type: 'date', warnings: [] }
    if (strings.every(v => !Number.isNaN(Date.parse(v)) && /[T ]\d{2}:\d{2}/.test(v))) return { type: 'datetime', warnings: [] }
    if (strings.some(v => v.length > 255)) return { type: 'text', warnings: [] }
    return { type: 'string', warnings: [] }
  }
  return { type: 'json', warnings: ['A non-scalar value was stored as JSON.'] }
}

function uniqueName(desired: string, used: Set<string>) {
  let name = desired; let index = 2
  while (used.has(name)) name = `${desired}_${index++}`
  used.add(name); return name
}

export function inferSchema(input: unknown, rootName = 'records'): DatabaseSchema {
  const tables: Table[] = []
  const relationships: Relationship[] = []
  const warnings: DatabaseSchema['warnings'] = []
  const usedTableNames = new Set<string>()
  let source: string
  try { source = JSON.stringify(input) } catch { throw new Error('Input must be JSON-serializable and cannot contain circular references.') }

  const buildTable = (desired: string, records: JsonRecord[], path: string, parent?: { table: Table; cardinality: 'one-to-one' | 'one-to-many' }, depth = 0): Table => {
    const tableName = uniqueName(normalizeName(desired), usedTableNames)
    const tableId = makeId('table', path)
    const allKeys = [...new Set(records.flatMap(record => Object.keys(record)))].sort()
    const scalarKeys = allKeys.filter(key => {
      const kinds = new Set(records.map(record => record[key]).filter(value => value !== null && value !== undefined).map(valueKind))
      // A field observed only as null/missing is still a field: it becomes a nullable column with
      // the documented string fallback and a low-confidence warning, never silently dropped.
      return kinds.has('scalar') || kinds.size !== 1 || depth >= MAX_NESTING_DEPTH
    })
    const columns: Column[] = []
    const usedColumnNames = new Set<string>()
    const explicitKey = scalarKeys.find(key => {
      const normalized = normalizeName(key)
      const values = records.map(record => record[key])
      // An identifier becomes the key only when its observed type can back a key: mixed-type values
      // (JSON) cannot, so the table gets a synthetic key and the field is kept as ordinary data.
      return (normalized === 'id' || normalized === `${singular(tableName)}_id`) && values.every(value => value !== null && value !== undefined && !isRecord(value) && !Array.isArray(value)) && new Set(values.map(String)).size === values.length && primitiveType(values).type !== 'json'
    })

    if (!explicitKey) {
      const syntheticName = uniqueName(`${singular(tableName)}_id`, usedColumnNames)
      columns.push({
      id: makeId('column', `${path}.__synthetic_id`), name: syntheticName, dataType: 'bigint', nullable: false, unique: true, primaryKey: true, synthetic: true,
      provenance: provenance(path, 'PK_SYNTHETIC_001', `No stable identifier was found in ${path}.`, 'A synthetic bigint key was added so every row has a deterministic relational identity.', 'medium', [], ['Choose an existing unique business key as the primary key.']),
      })
    }

    for (const key of scalarKeys) {
      const values = records.map(record => record[key])
      const inferred = primitiveType(values)
      const desiredName = normalizeName(key)
      const name = uniqueName(desiredName, usedColumnNames)
      const collided = name !== desiredName
      if (collided) warnings.push({ code: 'NORMALIZED_NAME_COLLISION', message: `“${key}” normalizes to an existing column name in “${tableName}”; it was renamed to “${name}”.`, jsonPath: `${path}.${key}` })
      const isPk = key === explicitKey
      columns.push({
        id: makeId('column', `${path}.${key}`), name, dataType: isPk && inferred.type === 'integer' ? 'bigint' : inferred.type,
        nullable: !isPk && values.some(value => value === null || value === undefined), unique: isPk, primaryKey: isPk,
        provenance: provenance(`${path}.${key}`, isPk ? 'PK_EXPLICIT_001' : 'FIELD_SCALAR_001', isPk ? `“${key}” matches an identifier naming rule.` : `“${key}” contains scalar or structurally heterogeneous JSON values.`, isPk ? 'It is used as the table primary key because it is consistently present and identifier-shaped.' : `Observed values map to the ${inferred.type} database type.`, isPk ? 'high' : inferred.warnings.length || collided ? 'low' : 'high', [...inferred.warnings, ...(collided ? [`The normalized name collided with another property and was changed to “${name}”.`] : [])], inferred.type === 'json' ? ['Split heterogeneous values into separate typed columns after reviewing every observed shape.'] : []),
      })
    }

    const table: Table = {
      id: tableId, name: tableName, columns, indexes: [], position: { x: (tables.length % 3) * 330, y: Math.floor(tables.length / 3) * 280 },
      provenance: provenance(path, parent ? (parent.cardinality === 'one-to-many' ? 'TABLE_ARRAY_OBJECT_001' : 'TABLE_NESTED_OBJECT_001') : 'TABLE_ROOT_001', parent ? `Nested ${parent.cardinality === 'one-to-many' ? 'object array' : 'object'} at ${path}.` : `Root JSON records at ${path}.`, parent ? 'A separate table preserves the nested structure without repeating the parent row.' : 'The root record set becomes the schema’s primary table.', 'high', [], parent?.cardinality === 'one-to-one' ? ['Inline the nested fields into the parent table.'] : []),
    }
    tables.push(table)

    if (records.some(record => Object.keys(record).length === 0)) warnings.push({ code: 'EMPTY_OBJECT', message: `An empty object at “${path}” has no fields to infer; only relational identity can be modeled.`, jsonPath: path })

    if (parent) {
      const parentPk = parent.table.columns.find(c => c.primaryKey)!
      const fk: Column = {
        id: makeId('column', `${path}.__parent_fk`), name: parentPk.name, dataType: parentPk.dataType, nullable: false, unique: parent.cardinality === 'one-to-one', primaryKey: false,
        provenance: provenance(path, 'FK_STRUCTURAL_001', `${path} is nested beneath ${parent.table.provenance.jsonPath}.`, 'A foreign key connects each child record to the parent that contained it.', 'high'),
      }
      if (table.columns.some(c => c.name === fk.name)) fk.name = `${singular(parent.table.name)}_${parentPk.name}`
      table.columns.push(fk)
      if (parent.cardinality === 'one-to-many') {
        const positionName = uniqueName('item_index', new Set(table.columns.map(column => column.name)))
        table.columns.push({
          id: makeId('column', `${path}.__item_index`), name: positionName, dataType: 'integer', nullable: false, unique: false, primaryKey: false, synthetic: true,
          provenance: provenance(path, 'ARRAY_POSITION_001', `${path} is ordered JSON array data.`, 'The zero-based array position is retained so repeated values and source ordering can be represented faithfully.', 'high'),
        })
      }
      relationships.push({
        id: makeId('rel', `${parent.table.id}:${table.id}`), name: `fk_${table.name}_${parent.table.name}`, sourceTableId: table.id, sourceColumnId: fk.id, targetTableId: parent.table.id, targetColumnId: parentPk.id, cardinality: parent.cardinality,
        provenance: provenance(path, parent.cardinality === 'one-to-many' ? 'REL_ARRAY_1N_001' : 'REL_OBJECT_11_001', `The child structure occurs ${parent.cardinality === 'one-to-many' ? 'as an array' : 'once'} inside its parent.`, `SchemaGrid inferred ${parent.table.name} (1) → ${table.name} (${parent.cardinality === 'one-to-many' ? 'N' : '1'}).`, 'high', [], parent.cardinality === 'one-to-one' ? ['Merge the child into the parent if it has no independent lifecycle.'] : []),
      })
    }

    for (const key of allKeys) {
      const values = records.map(record => record[key]).filter(v => v !== null && v !== undefined)
      const kinds = new Set(values.map(valueKind))
      if (kinds.size > 1) {
        warnings.push({ code: 'HETEROGENEOUS_FIELD', message: `“${key}” contains incompatible JSON shapes (${[...kinds].join(', ')}); the complete value is preserved in a JSON column.`, jsonPath: `${path}.${key}` })
        continue
      }
      if (depth >= MAX_NESTING_DEPTH && kinds.size) {
        warnings.push({ code: 'MAX_NESTING_DEPTH', message: `Nesting beyond ${MAX_NESTING_DEPTH} levels at “${key}” is preserved as JSON to avoid blocking the browser.`, jsonPath: `${path}.${key}` })
        continue
      }
      const objectValues = values.filter(isRecord)
      const arrays = values.filter(Array.isArray) as unknown[][]
      if (objectValues.length) buildTable(key, objectValues, `${path}.${key}`, { table, cardinality: 'one-to-one' }, depth + 1)
      if (arrays.length) {
        const items = arrays.flat()
        const objectItems = items.filter(isRecord)
        const nonObjectItems = items.filter(item => !isRecord(item))
        if (objectItems.length && nonObjectItems.length) {
          const child = buildTable(key, items.map(value => ({ value })), `${path}.${key}[]`, { table, cardinality: 'one-to-many' }, depth + 1)
          const valueColumn = child.columns.find(column => column.name === 'value')
          if (valueColumn) valueColumn.provenance = provenance(`${path}.${key}[]`, 'ARRAY_HETEROGENEOUS_001', `“${key}” mixes object and non-object array elements.`, 'Each complete element is preserved in a JSON value column; no array elements are discarded.', 'low', ['A single normalized child-table shape cannot faithfully represent every observed element.'], ['Split the source into homogeneous arrays before inference.'])
          warnings.push({ code: 'HETEROGENEOUS_ARRAY', message: `“${key}” mixes object and non-object values; elements are preserved as JSON rather than partially normalized.`, jsonPath: `${path}.${key}` })
        }
        else if (objectItems.length) buildTable(key, objectItems, `${path}.${key}[]`, { table, cardinality: 'one-to-many' }, depth + 1)
        else if (items.length) {
          const child = buildTable(key, items.map(value => ({ value } as JsonRecord)), `${path}.${key}[]`, { table, cardinality: 'one-to-many' }, depth + 1)
          const valueColumn = child.columns.find(c => c.name === 'value')
          if (valueColumn) valueColumn.provenance = provenance(`${path}.${key}[]`, 'ARRAY_PRIMITIVE_001', `“${key}” is an array of primitive values.`, 'A supporting table preserves each value and its parent association.', 'high', [], ['Use a database array or JSON column when portability is not required.'])
        } else warnings.push({ code: 'EMPTY_ARRAY', message: `Could not infer the element structure of empty array “${key}”.`, jsonPath: `${path}.${key}` })
      }
    }
    return table
  }

  if (Array.isArray(input)) {
    const objects = input.filter(isRecord)
    if (objects.length && objects.length !== input.length) {
      buildTable(rootName, input.map(value => ({ value })), '$[]')
      warnings.push({ code: 'HETEROGENEOUS_ROOT_ARRAY', message: 'The root array mixes objects and non-objects; every element is preserved in a JSON value column.', jsonPath: '$[]' })
    }
    else if (objects.length) buildTable(rootName, objects, '$[]')
    else buildTable(rootName, input.length ? input.map(value => ({ value })) : [{}], '$[]')
    if (input.length === 0) warnings.push({ code: 'EMPTY_ROOT_ARRAY', message: 'The empty root array has no element shape to infer.', jsonPath: '$[]' })
  } else if (isRecord(input)) {
    const rootValues = Object.values(input)
    const hasScalar = rootValues.some(value => !isRecord(value) && !Array.isArray(value))
    if (!hasScalar && rootValues.length) {
      warnings.push({ code: 'ROOT_CONTAINER_FLATTENED', message: 'The root object is treated as a collection envelope; its child collections become independent root tables.', jsonPath: '$' })
      for (const [key, value] of Object.entries(input)) {
        if (Array.isArray(value)) {
          const objects = value.filter(isRecord)
          // Same rule as a mixed root array: every element is preserved, none is dropped.
          if (objects.length && objects.length !== value.length) {
            buildTable(key, value.map(item => ({ value: item })), `$.${key}[]`)
            warnings.push({ code: 'HETEROGENEOUS_ROOT_ARRAY', message: `Root collection “${key}” mixes objects and non-objects; every element is preserved in a JSON value column.`, jsonPath: `$.${key}[]` })
          }
          else if (objects.length) buildTable(key, objects, `$.${key}[]`)
          else if (value.length) buildTable(key, value.map(item => ({ value: item })), `$.${key}[]`)
          else warnings.push({ code: 'EMPTY_ROOT_ARRAY', message: `Could not infer empty root collection “${key}”.`, jsonPath: `$.${key}` })
        } else if (isRecord(value)) buildTable(key, [value], `$.${key}`)
      }
    } else buildTable(rootName, [input], '$')
  }
  else buildTable(rootName, [{ value: input }], '$')

  for (const sourceTable of tables) {
    for (const column of sourceTable.columns) {
      if (column.primaryKey || column.synthetic || !column.name.endsWith('_id')) continue
      if (relationships.some(relationship => relationship.sourceColumnId === column.id)) continue
      const prefix = column.name.slice(0, -3)
      const targetTable = tables.find(candidate => candidate.id !== sourceTable.id && (candidate.name === prefix || singular(candidate.name) === prefix))
      const targetPk = targetTable?.columns.find(candidate => candidate.primaryKey)
      if (!targetTable || !targetPk) continue
      const compatibleNumericKey = ['integer', 'bigint'].includes(targetPk.dataType) && ['integer', 'bigint'].includes(column.dataType)
      if (targetPk.dataType !== column.dataType && !compatibleNumericKey) continue
      if (compatibleNumericKey) column.dataType = targetPk.dataType
      relationships.push({
        id: makeId('rel', `suggestion:${sourceTable.id}:${column.id}:${targetTable.id}`), name: `fk_${sourceTable.name}_${targetTable.name}_suggested`, sourceTableId: sourceTable.id, sourceColumnId: column.id, targetTableId: targetTable.id, targetColumnId: targetPk.id, cardinality: 'one-to-many',
        provenance: provenance(column.provenance.jsonPath, 'REL_NAMING_SUGGESTION_001', `“${column.name}” resembles the identifier for “${targetTable.name}”.`, 'A compatible foreign key is suggested from the naming convention. Review and confirm it because names alone cannot prove a relationship.', 'low', ['This relationship was inferred from naming, not nesting.'], ['Leave the field unlinked if it refers to an external system.']),
      })
    }
  }

  const now = new Date().toISOString()
  return { version: 1, id: makeId('schema', hashText(source)), name: `${normalizeName(rootName)} schema`, tables, relationships, warnings, metadata: { createdAt: now, updatedAt: now, sourceHash: hashText(source) } }
}
