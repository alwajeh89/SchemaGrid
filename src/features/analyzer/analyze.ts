import { AnalysisIssue, DatabaseSchema, cloneSchema, emptyProvenance, makeId, referenceableAlone } from '../../models/schema'

export function analyzeSchema(schema: DatabaseSchema): AnalysisIssue[] {
  const issues: AnalysisIssue[] = []
  const tableNames = new Set<string>()
  for (const table of schema.tables) {
    const lower = table.name.toLowerCase()
    if (tableNames.has(lower)) issues.push({ id: `dup-table-${table.id}`, code: 'STRUCT_DUPLICATE_TABLE', severity: 'critical', title: 'Duplicate table name', explanation: `More than one table is named “${table.name}”.`, recommendation: 'Rename one table so SQL identifiers remain unique.', tableId: table.id })
    tableNames.add(lower)
    if (!/^[a-z][a-z0-9_]*$/.test(table.name)) issues.push({ id: `table-name-${table.id}`, code: 'STYLE_TABLE_NAMING', severity: 'information', title: 'Inconsistent table naming', explanation: `“${table.name}” does not follow lowercase snake_case.`, recommendation: 'Adopt one naming convention across tables and columns.', tableId: table.id })
    if (!table.columns.length) issues.push({ id: `empty-${table.id}`, code: 'STRUCT_EMPTY_TABLE', severity: 'critical', title: 'Table has no columns', explanation: `“${table.name}” cannot be emitted as a portable CREATE TABLE statement without columns.`, recommendation: 'Add at least one column or remove the table.', tableId: table.id })
    if (!table.columns.some(c => c.primaryKey)) issues.push({ id: `pk-${table.id}`, code: 'STRUCT_MISSING_PRIMARY_KEY', severity: 'critical', title: 'Missing primary key', explanation: `“${table.name}” has no column that uniquely identifies a row.`, recommendation: 'Add a synthetic bigint primary key.', tableId: table.id, autoFix: { type: 'add-primary-key', payload: { tableId: table.id } } })
    const columnNames = new Set<string>()
    for (const column of table.columns) {
      if (columnNames.has(column.name.toLowerCase())) issues.push({ id: `dup-col-${column.id}`, code: 'STRUCT_DUPLICATE_COLUMN', severity: 'critical', title: 'Duplicate column name', explanation: `“${column.name}” appears more than once in “${table.name}”.`, recommendation: 'Rename the duplicate column.', tableId: table.id, columnId: column.id })
      columnNames.add(column.name.toLowerCase())
      if (column.primaryKey && column.nullable) issues.push({ id: `nullable-pk-${column.id}`, code: 'CONSTRAINT_NULLABLE_PRIMARY_KEY', severity: 'critical', title: 'Nullable primary key', explanation: `${table.name}.${column.name} is both nullable and a primary key, which is not a valid relational constraint.`, recommendation: 'Make the primary-key column NOT NULL.', tableId: table.id, columnId: column.id })
      if ((column.primaryKey || column.unique) && column.dataType === 'json') issues.push({ id: `json-key-${column.id}`, code: 'CONSTRAINT_JSON_KEY', severity: 'critical', title: 'JSON column used as a key', explanation: `${table.name}.${column.name} uses JSON as a primary or unique key, which is not portable and cannot back a reliable foreign key.`, recommendation: 'Use a scalar identifier column and keep JSON for non-key document data.', tableId: table.id, columnId: column.id })
      if (/[A-Z\s-]/.test(column.name)) issues.push({ id: `name-${column.id}`, code: 'STYLE_COLUMN_NAMING', severity: 'information', title: 'Inconsistent naming', explanation: `“${column.name}” does not follow snake_case.`, recommendation: 'Use lowercase snake_case consistently.', tableId: table.id, columnId: column.id })
    }
    if (table.columns.length > 20) issues.push({ id: `wide-${table.id}`, code: 'DESIGN_WIDE_TABLE', severity: 'warning', title: 'Wide table', explanation: `“${table.name}” contains ${table.columns.length} columns, which may combine multiple concerns.`, recommendation: 'Review cohesive groups of fields; splitting may improve maintainability. This is a heuristic, not proof of a normalization violation.', tableId: table.id })
    const indexNames = new Set<string>()
    for (const index of table.indexes) {
      if (indexNames.has(index.name.toLowerCase())) issues.push({ id: `dup-index-${index.id}`, code: 'STRUCT_DUPLICATE_INDEX', severity: 'critical', title: 'Duplicate index name', explanation: `“${index.name}” appears more than once on “${table.name}”.`, recommendation: 'Rename one index so generated SQL identifiers remain unambiguous.', tableId: table.id })
      indexNames.add(index.name.toLowerCase())
      if (!index.columnIds.length || index.columnIds.some(id => !table.columns.some(column => column.id === id))) issues.push({ id: `broken-index-${index.id}`, code: 'INDEX_BROKEN_REFERENCE', severity: 'critical', title: 'Broken index definition', explanation: `“${index.name}” contains no columns or points to a deleted column.`, recommendation: 'Remove the index or select existing columns.', tableId: table.id })
    }
  }
  const relationshipKeys = new Set<string>()
  for (const rel of schema.relationships) {
    const source = schema.tables.find(t => t.id === rel.sourceTableId)
    const target = schema.tables.find(t => t.id === rel.targetTableId)
    const sourceColumn = source?.columns.find(c => c.id === rel.sourceColumnId)
    const targetColumn = target?.columns.find(c => c.id === rel.targetColumnId)
    if (!source || !target || !sourceColumn || !targetColumn) {
      issues.push({ id: `broken-${rel.id}`, code: 'REL_BROKEN_REFERENCE', severity: 'critical', title: 'Broken foreign key reference', explanation: `“${rel.name}” points to a table or column that no longer exists.`, recommendation: 'Remove the relationship or choose valid source and target columns.' }); continue
    }
    if (sourceColumn.id === targetColumn.id) issues.push({ id: `self-column-${rel.id}`, code: 'REL_SELF_COLUMN', severity: 'critical', title: 'Column references itself', explanation: `“${rel.name}” makes ${source.name}.${sourceColumn.name} reference itself, which constrains nothing and is rejected by MySQL.`, recommendation: 'Remove the relationship, or reference the key from a separate column (for example parent_id) for a real self-reference.', tableId: source.id, columnId: sourceColumn.id })
    if (sourceColumn.dataType !== targetColumn.dataType) issues.push({ id: `type-${rel.id}`, code: 'REL_TYPE_MISMATCH', severity: 'critical', title: 'Foreign key type mismatch', explanation: `${source.name}.${sourceColumn.name} is ${sourceColumn.dataType}, while ${target.name}.${targetColumn.name} is ${targetColumn.dataType}.`, recommendation: `Align the foreign key to ${targetColumn.dataType}.`, tableId: source.id, columnId: sourceColumn.id, autoFix: { type: 'align-foreign-key-type', payload: { tableId: source.id, columnId: sourceColumn.id, dataType: targetColumn.dataType } } })
    if (!referenceableAlone(target, targetColumn)) issues.push({ id: `target-key-${rel.id}`, code: 'REL_TARGET_NOT_UNIQUE', severity: 'critical', title: 'Foreign key target is not unique', explanation: targetColumn.primaryKey ? `${target.name}.${targetColumn.name} is one column of a composite primary key, so it is not unique by itself and cannot be referenced alone.` : `${target.name}.${targetColumn.name} is neither a primary key nor unique, so it cannot be a portable referenced key.`, recommendation: 'Reference a primary/unique key, or add a reviewed uniqueness constraint to the target column.', tableId: target.id, columnId: targetColumn.id })
    if (rel.cardinality === 'one-to-one' && !sourceColumn.primaryKey && !sourceColumn.unique) issues.push({ id: `one-one-${rel.id}`, code: 'REL_ONE_TO_ONE_NOT_ENFORCED', severity: 'warning', title: 'One-to-one cardinality is not enforced', explanation: `${source.name}.${sourceColumn.name} is not unique, so multiple source rows can reference the same target row.`, recommendation: 'Make the source foreign-key column unique if the relationship is truly one-to-one.', tableId: source.id, columnId: sourceColumn.id })
    const key = `${rel.sourceTableId}:${rel.sourceColumnId}:${rel.targetTableId}:${rel.targetColumnId}`
    if (relationshipKeys.has(key)) issues.push({ id: `repeat-${rel.id}`, code: 'REL_REDUNDANT', severity: 'warning', title: 'Potentially redundant relationship', explanation: 'An identical foreign key mapping already exists.', recommendation: 'Remove the duplicate after confirming it has no distinct business meaning.' })
    relationshipKeys.add(key)
    if (!source.indexes.some(i => i.columnIds.includes(sourceColumn.id)) && !sourceColumn.primaryKey && !sourceColumn.unique) issues.push({ id: `index-${rel.id}`, code: 'PERF_FK_INDEX', severity: 'information', title: 'Foreign key index suggested', explanation: `${source.name}.${sourceColumn.name} is frequently used for joins but has no index.`, recommendation: 'Add a non-unique index to improve joins and parent-row checks.', tableId: source.id, columnId: sourceColumn.id, autoFix: { type: 'add-foreign-key-index', payload: { tableId: source.id, columnId: sourceColumn.id } } })
  }
  const graph = new Map(schema.tables.map(t => [t.id, [] as string[]]))
  schema.relationships.forEach(r => graph.get(r.sourceTableId)?.push(r.targetTableId))
  const visiting = new Set<string>(), visited = new Set<string>(); let cycle = false
  const visit = (id: string) => { if (visiting.has(id)) { cycle = true; return }; if (visited.has(id)) return; visiting.add(id); graph.get(id)?.forEach(visit); visiting.delete(id); visited.add(id) }
  schema.tables.forEach(t => visit(t.id))
  if (cycle) issues.push({ id: 'schema-cycle', code: 'REL_CIRCULAR_DEPENDENCY', severity: 'information', title: 'Circular foreign key dependency', explanation: 'The relationship graph contains a cycle.', recommendation: 'SchemaGrid emits foreign keys after CREATE TABLE statements, so generated SQL remains valid. Review whether the cycle reflects the domain.' })
  for (const table of schema.tables) {
    for (const column of table.columns.filter(c => !c.primaryKey && c.name.endsWith('_id'))) if (!schema.relationships.some(r => r.sourceColumnId === column.id)) issues.push({ id: `missing-rel-${column.id}`, code: 'DESIGN_MISSING_RELATIONSHIP', severity: 'warning', title: 'Possible missing relationship', explanation: `${table.name}.${column.name} looks like a foreign-key field but is not linked. Naming is suggestive, not proof.`, recommendation: 'Check whether this identifier should reference another table, and create the relationship only if the domain confirms it.', tableId: table.id, columnId: column.id })
    const linkedColumns = new Set(schema.relationships.filter(r => r.sourceTableId === table.id).map(r => r.sourceColumnId))
    if (table.columns.length <= 3 && linkedColumns.size >= 2) issues.push({ id: `junction-${table.id}`, code: 'DESIGN_JUNCTION_REVIEW', severity: 'information', title: 'Review compact junction table', explanation: `“${table.name}” mainly connects other tables. It may be a valid many-to-many bridge, or unnecessary indirection.`, recommendation: 'Keep it when the relationship is many-to-many or carries attributes; otherwise consider a direct foreign key. This is heuristic guidance.', tableId: table.id })
  }
  return issues
}

export function applyAutoFix(schema: DatabaseSchema, issue: AnalysisIssue): DatabaseSchema {
  if (!issue.autoFix) return schema
  const next = cloneSchema(schema); const p = issue.autoFix.payload
  const table = next.tables.find(t => t.id === p.tableId); if (!table) return schema
  if (issue.autoFix.type === 'add-primary-key' && !table.columns.some(column => column.primaryKey)) { const base = `${table.name.replace(/s$/, '')}_id`; let name = base; let counter = 2; while (table.columns.some(column => column.name.toLowerCase() === name.toLowerCase())) name = `${base}_${counter++}`; table.columns.unshift({ id: makeId('column', `${table.id}.generated_pk.${name}`), name, dataType: 'bigint', nullable: false, unique: true, primaryKey: true, synthetic: true, provenance: emptyProvenance('$', 'FIX_ADD_PRIMARY_KEY') }) }
  if (issue.autoFix.type === 'align-foreign-key-type') { const column = table.columns.find(c => c.id === p.columnId); if (column && ['string','text','integer','bigint','decimal','boolean','date','datetime','json'].includes(p.dataType)) column.dataType = p.dataType as typeof column.dataType }
  if (issue.autoFix.type === 'add-foreign-key-index' && p.columnId && table.columns.some(column => column.id === p.columnId) && !table.indexes.some(index => index.columnIds.length === 1 && index.columnIds[0] === p.columnId)) table.indexes.push({ id: makeId('index', `${table.id}.${p.columnId}`), name: `idx_${table.name}_${table.columns.find(c => c.id === p.columnId)?.name ?? 'fk'}`, columnIds: [p.columnId], unique: false })
  next.metadata.updatedAt = new Date().toISOString(); return next
}
