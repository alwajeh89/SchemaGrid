import { DatabaseSchema } from '../../models/schema'

export interface Change { id: string; kind: 'added' | 'removed' | 'modified' | 'renamed'; entity: 'table' | 'column' | 'relationship' | 'index'; title: string; detail: string }
export function compareSchemas(before: DatabaseSchema, after: DatabaseSchema): Change[] {
  const changes: Change[] = []
  const beforeTables = new Map(before.tables.map(t => [t.id, t])); const afterTables = new Map(after.tables.map(t => [t.id, t]))
  before.tables.forEach(table => { if (!afterTables.has(table.id)) changes.push({ id: `table-r-${table.id}`, kind: 'removed', entity: 'table', title: `Removed table ${table.name}`, detail: 'The table is not present in the newer schema.' }) })
  after.tables.forEach(table => {
    const old = beforeTables.get(table.id)
    if (!old) { changes.push({ id: `table-a-${table.id}`, kind: 'added', entity: 'table', title: `Added table ${table.name}`, detail: 'A new table appears in the newer schema.' }); return }
    if (old.name !== table.name) changes.push({ id: `table-n-${table.id}`, kind: 'renamed', entity: 'table', title: `${old.name} → ${table.name}`, detail: 'Stable table identity indicates a reliable rename.' })
    const oldCols = new Map(old.columns.map(c => [c.id, c])); const newCols = new Map(table.columns.map(c => [c.id, c]))
    old.columns.forEach(c => { if (!newCols.has(c.id)) changes.push({ id: `col-r-${c.id}`, kind: 'removed', entity: 'column', title: `Removed ${old.name}.${c.name}`, detail: 'Column removed.' }) })
    table.columns.forEach(c => { const prev = oldCols.get(c.id); if (!prev) changes.push({ id: `col-a-${c.id}`, kind: 'added', entity: 'column', title: `Added ${table.name}.${c.name}`, detail: `New ${c.dataType} column.` }); else { const fields = (['name','dataType','nullable','unique','primaryKey','defaultValue'] as const).filter(k => prev[k] !== c[k]); if (fields.length) changes.push({ id: `col-m-${c.id}`, kind: prev.name !== c.name && fields.length === 1 ? 'renamed' : 'modified', entity: 'column', title: `Changed ${table.name}.${prev.name}`, detail: fields.map(k => `${k}: ${String(prev[k])} → ${String(c[k])}`).join(', ') }) } })
    const oldIndexes = new Map(old.indexes.map(index => [index.id, index])); const newIndexes = new Map(table.indexes.map(index => [index.id, index]))
    old.indexes.forEach(index => { if (!newIndexes.has(index.id)) changes.push({ id: `index-r-${index.id}`, kind: 'removed', entity: 'index', title: `Removed index ${index.name}`, detail: `Index removed from ${old.name}.` }) })
    table.indexes.forEach(index => { const previous = oldIndexes.get(index.id); if (!previous) changes.push({ id: `index-a-${index.id}`, kind: 'added', entity: 'index', title: `Added index ${index.name}`, detail: `Index added to ${table.name}.` }); else if (previous.name !== index.name || previous.unique !== index.unique || previous.columnIds.join(':') !== index.columnIds.join(':')) changes.push({ id: `index-m-${index.id}`, kind: previous.name !== index.name && previous.unique === index.unique && previous.columnIds.join(':') === index.columnIds.join(':') ? 'renamed' : 'modified', entity: 'index', title: `Changed index ${previous.name}`, detail: 'Index name, uniqueness, or indexed columns changed.' }) })
  })
  const beforeRels = new Map(before.relationships.map(r => [r.id, r])); const afterRels = new Map(after.relationships.map(r => [r.id, r]))
  before.relationships.forEach(r => { if (!afterRels.has(r.id)) changes.push({ id: `rel-r-${r.id}`, kind: 'removed', entity: 'relationship', title: `Removed ${r.name}`, detail: 'Foreign key relationship removed.' }) })
  after.relationships.forEach(r => { const old = beforeRels.get(r.id); if (!old) changes.push({ id: `rel-a-${r.id}`, kind: 'added', entity: 'relationship', title: `Added ${r.name}`, detail: 'Foreign key relationship added.' }); else { const fields = (['name','sourceTableId','sourceColumnId','targetTableId','targetColumnId','cardinality'] as const).filter(field => old[field] !== r[field]); if (old.provenance.confirmed !== r.provenance.confirmed) fields.push('name'); if (fields.length) changes.push({ id: `rel-m-${r.id}`, kind: 'modified', entity: 'relationship', title: `Changed ${r.name}`, detail: 'Endpoints, cardinality, name, or user-confirmation state changed.' }) } })
  return changes
}
