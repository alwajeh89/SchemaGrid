import type { DatabaseSchema, Relationship, Table } from '../../models/schema'

export interface EndpointNotation { maximum: 'one' | 'many'; minimum: 'zero' | 'one' | 'unknown' }
export interface RelationshipNotation { source: EndpointNotation; target: EndpointNotation; label: string; description: string }

// A PK flag may be one member of a composite key. Only an individually unique
// FK constrains the number of dependent rows to one.
function individuallyUnique(table: Table | undefined, columnId: string) {
  const column = table?.columns.find(item => item.id === columnId)
  return !!column && (column.unique || (column.primaryKey && table!.columns.filter(item => item.primaryKey).length === 1) || table!.indexes.some(index => index.unique && index.columnIds.length === 1 && index.columnIds[0] === columnId))
}
export function relationshipNotation(schema: Pick<DatabaseSchema, 'tables'>, relationship: Relationship): RelationshipNotation {
  const sourceTable = schema.tables.find(table => table.id === relationship.sourceTableId)
  const targetTable = schema.tables.find(table => table.id === relationship.targetTableId)
  const sourceColumn = sourceTable?.columns.find(column => column.id === relationship.sourceColumnId)
  const targetColumn = targetTable?.columns.find(column => column.id === relationship.targetColumnId)
  const confirmedMany = relationship.cardinality === 'many-to-many' && relationship.provenance.confirmed
  const uniqueFk = individuallyUnique(sourceTable, relationship.sourceColumnId) && individuallyUnique(targetTable, relationship.targetColumnId)
  const source: EndpointNotation = { maximum: !confirmedMany && (uniqueFk || (relationship.cardinality === 'one-to-one' && relationship.provenance.confirmed)) ? 'one' : 'many', minimum: 'unknown' }
  const target: EndpointNotation = { maximum: confirmedMany ? 'many' : 'one', minimum: confirmedMany || !sourceColumn ? 'unknown' : sourceColumn.nullable ? 'zero' : 'one' }
  const label = `${source.maximum === 'many' ? 'N' : '1'} : ${target.maximum === 'many' ? 'N' : '1'}`
  const from = `${sourceTable?.name ?? relationship.sourceTableId}.${sourceColumn?.name ?? relationship.sourceColumnId}`
  const to = `${targetTable?.name ?? relationship.targetTableId}.${targetColumn?.name ?? relationship.targetColumnId}`
  const optionality = target.minimum === 'zero' ? 'The foreign key is nullable (zero or one referenced row).' : target.minimum === 'one' ? 'The foreign key is required (one referenced row).' : 'Endpoint minimums are unspecified by the confirmed relationship metadata.'
  const metadata = !relationship.provenance.confirmed && relationship.cardinality !== 'one-to-many' && !uniqueFk ? ' Unconfirmed cardinality is not treated as a uniqueness constraint.' : ''
  return { source, target, label, description: `${from} → ${to}. ${label.replaceAll(' ', '')}. ${optionality} The dependent-side minimum is unspecified.${metadata}` }
}
