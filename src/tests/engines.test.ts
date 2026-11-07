import { describe, expect, it } from 'vitest'
import { inferSchema } from '../features/schema-inference/infer'
import { generateSql, quoteIdentifier } from '../features/sql-generator/generate'
import { analyzeSchema, applyAutoFix } from '../features/analyzer/analyze'
import { compareSchemas } from '../features/compare/compare'
import { addColumn, addRelationship, addTable, confirmRelationship, deleteColumn, deleteRelationship, deleteTable, renameTable, updateColumn, updatePosition } from '../features/schema-inspector/operations'
import { deserializeProject, serializeProject } from '../features/project-manager/persistence'
import { SchemaProject, cloneSchema } from '../models/schema'
import { MAX_JSON_INPUT_CHARS, useAppStore } from '../stores/useAppStore'
import { layoutSchema, relationshipHandleIds } from '../features/erd-editor/layout'
import { buildOrthogonalRoute, relationshipAnchorSides, relationshipRouteSlots, routeIntersectsObstacles, routeMetrics, roundedOrthogonalPath, routingObstacles } from '../features/erd-editor/routing'

function crossingFixture() {
  let schema = inferSchema({ id: 1 }, 'anchor')
  schema = addTable(schema, 'bravo'); schema = addTable(schema, 'charlie'); schema = addTable(schema, 'delta')
  const [anchor, bravo, charlie, delta] = schema.tables
  anchor.position = { x: 0, y: 0 }; bravo.position = { x: 0, y: 320 }; charlie.position = { x: 620, y: 0 }; delta.position = { x: 620, y: 320 }
  schema = addRelationship(schema, anchor.id, anchor.columns[0].id, delta.id, delta.columns[0].id)
  schema = addRelationship(schema, bravo.id, bravo.columns[0].id, charlie.id, charlie.columns[0].id)
  return schema
}

function centerLineCrossings(schema: ReturnType<typeof crossingFixture>) {
  const point = (id: string) => { const table = schema.tables.find(item => item.id === id)!; return { x: table.position.x + 136, y: table.position.y + 47 } }
  const segments = schema.relationships.map(relationship => ({ a: point(relationship.sourceTableId), b: point(relationship.targetTableId), ids: new Set([relationship.sourceTableId, relationship.targetTableId]) }))
  const orientation = (a: {x:number;y:number}, b: {x:number;y:number}, c: {x:number;y:number}) => Math.sign((b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y))
  let crossings = 0
  for (let left = 0; left < segments.length; left += 1) for (let right = left + 1; right < segments.length; right += 1) if (![...segments[left].ids].some(id => segments[right].ids.has(id)) && orientation(segments[left].a, segments[left].b, segments[right].a) !== orientation(segments[left].a, segments[left].b, segments[right].b) && orientation(segments[right].a, segments[right].b, segments[left].a) !== orientation(segments[right].a, segments[right].b, segments[left].b)) crossings += 1
  return crossings
}

describe('schema inference', () => {
  it('infers scalar columns and an explicit primary key', () => { const schema = inferSchema([{ id: 1, name: 'Ada', active: true }], 'users'); const users = schema.tables[0]; expect(users.name).toBe('users'); expect(users.columns.find(c => c.name === 'id')?.primaryKey).toBe(true); expect(users.columns.find(c => c.name === 'active')?.dataType).toBe('boolean') })
  it('adds a synthetic key when no reliable identifier exists', () => { const table = inferSchema({ name: 'Ada' }, 'people').tables[0]; expect(table.columns.find(c => c.synthetic)?.primaryKey).toBe(true) })
  it('rejects duplicate sample identifiers as a primary key', () => { const table = inferSchema([{ id: 1, name: 'A' }, { id: 1, name: 'B' }], 'people').tables[0]; expect(table.columns.find(c => c.synthetic)?.primaryKey).toBe(true); expect(table.columns.find(c => c.name === 'id')?.primaryKey).toBe(false) })
  it('normalizes nested objects into one-to-one child tables', () => { const schema = inferSchema({ id: 1, profile: { displayName: 'Ada' } }, 'users'); expect(schema.tables.map(t => t.name)).toContain('profile'); expect(schema.relationships[0].cardinality).toBe('one-to-one') })
  it('normalizes arrays of objects and examines all records', () => { const schema = inferSchema({ id: 1, orders: [{ id: 1, total: 9 }, { id: 2, note: 'gift' }] }, 'customers'); const orders = schema.tables.find(t => t.name === 'orders')!; expect(orders.columns.map(c => c.name)).toEqual(expect.arrayContaining(['total','note'])); expect(orders.columns.find(c => c.name === 'total')?.nullable).toBe(true); expect(schema.relationships[0].cardinality).toBe('one-to-many') })
  it('normalizes arrays of primitive values', () => { const schema = inferSchema({ id: 1, tags: ['a','b'] }, 'posts'); const tags = schema.tables.find(t => t.name === 'tags')!; expect(tags.columns.some(c => c.name === 'value')).toBe(true); expect(tags.columns.find(c => c.name === 'value')?.provenance.ruleId).toBe('ARRAY_PRIMITIVE_001') })
  it('reports empty arrays without inventing fields', () => { const schema = inferSchema({ id: 1, children: [] }, 'parents'); expect(schema.warnings.some(w => w.code === 'EMPTY_ARRAY')).toBe(true) })
  it('handles null and mixed primitive types safely', () => { const schema = inferSchema([{ value: 1 }, { value: 'one' }, { value: null }], 'items'); const value = schema.tables[0].columns.find(c => c.name === 'value')!; expect(value.dataType).toBe('json'); expect(value.nullable).toBe(true); expect(value.provenance.confidence).toBe('low') })
  it('tracks explanations to JSON paths deterministically', () => { const a = inferSchema({ id: 1, orders: [{ total: 12 }] }, 'customers'); const b = inferSchema({ id: 1, orders: [{ total: 12 }] }, 'customers'); expect(a.tables.map(t => t.id)).toEqual(b.tables.map(t => t.id)); expect(a.tables.find(t => t.name === 'orders')?.provenance.jsonPath).toBe('$.orders[]'); expect(a.relationships[0].provenance.ruleId).toBe('REL_ARRAY_1N_001') })
  it('suggests compatible naming-based relationships with low confidence', () => { const schema = inferSchema({ products: [{ id: 5, name: 'Pen' }], sales: [{ id: 2, productId: 5 }] }, 'catalog'); const suggestion = schema.relationships.find(r => r.provenance.ruleId === 'REL_NAMING_SUGGESTION_001'); expect(suggestion?.provenance.confidence).toBe('low'); expect(suggestion?.provenance.confirmed).toBe(false) })
  it('processes a reasonably large nested document across all records', () => { const input = { customers: Array.from({ length: 400 }, (_, id) => ({ id, name: `Customer ${id}`, orders: Array.from({ length: 3 }, (__, order) => ({ id: id * 10 + order, total: order + 0.5, note: order === 2 ? 'priority' : undefined })) })) }; const schema = inferSchema(input, 'large'); expect(schema.tables).toHaveLength(2); expect(schema.tables.find(t => t.name === 'orders')?.columns.find(c => c.name === 'note')?.nullable).toBe(true); expect(schema.relationships).toHaveLength(1) })
  it('preserves every heterogeneous array element as JSON instead of discarding primitives', () => { const schema = inferSchema({ id: 1, values: [{ code: 'a' }, 'raw', 7] }, 'events'); const values = schema.tables.find(table => table.name === 'values')!; expect(values.columns.find(column => column.name === 'value')?.dataType).toBe('json'); expect(values.columns.some(column => column.name === 'item_index')).toBe(true); expect(schema.warnings.some(warning => warning.code === 'HETEROGENEOUS_ARRAY')).toBe(true) })
  it('disambiguates property names that normalize to the same SQL column', () => { const table = inferSchema({ id: 1, 'display-name': 'Ada', 'display name': 'Lovelace' }, 'people').tables[0]; expect(new Set(table.columns.map(column => column.name)).size).toBe(table.columns.length); expect(table.columns.map(column => column.name)).toEqual(expect.arrayContaining(['display_name', 'display_name_2'])) })
  it('warns when exact large integers may already have lost JSON precision', () => { const column = inferSchema({ id: 9_007_199_254_740_992 }, 'events').tables[0].columns.find(item => item.name === 'id')!; expect(column.dataType).toBe('bigint'); expect(column.provenance.warnings.join(' ')).toMatch(/safe integer range/i) })
  it('reports empty root arrays and limits pathological nesting without dropping the tail', () => { expect(inferSchema([], 'empty').warnings.some(warning => warning.code === 'EMPTY_ROOT_ARRAY')).toBe(true); let input: Record<string, unknown> = { value: 'leaf' }; for (let index = 0; index < 40; index += 1) input = { child: input }; const schema = inferSchema(input, 'deep'); expect(schema.warnings.some(warning => warning.code === 'MAX_NESTING_DEPTH')).toBe(true); expect(schema.tables.at(-1)?.columns.some(column => column.dataType === 'json')).toBe(true) })
  it('handles dozens of tables and hundreds of fields within the documented practical scale', () => { const input = Object.fromEntries(Array.from({ length: 60 }, (_, table) => [`entity_${table}`, [Object.fromEntries([['id', table], ...Array.from({ length: 12 }, (__, field) => [`field_${field}`, `${table}-${field}`])])]])); const started = performance.now(); const schema = inferSchema(input, 'scale'); const sql = generateSql(schema, 'postgresql').sql; expect(schema.tables).toHaveLength(60); expect(sql.match(/CREATE TABLE/g)).toHaveLength(60); expect(performance.now() - started).toBeLessThan(3_000) })
})

describe('SQL generation', () => {
  const schema = inferSchema({ id: 1, order: 'first', createdAt: '2026-01-01T10:00:00Z' }, 'user')
  it('escapes identifiers for both dialects', () => { expect(quoteIdentifier('order','postgresql')).toBe('"order"'); expect(quoteIdentifier('order','mysql')).toBe('`order`') })
  it('generates PostgreSQL-specific types and constraints', () => { const sql = generateSql(schema,'postgresql').sql; expect(sql).toContain('TIMESTAMPTZ'); expect(sql).toContain('PRIMARY KEY'); expect(sql).toContain('CREATE TABLE "user"') })
  it('generates MySQL-specific types', () => { const sql = generateSql(schema,'mysql').sql; expect(sql).toContain('DATETIME'); expect(sql).toContain('CREATE TABLE `user`') })
  it('emits foreign keys after table creation for cycle safety', () => { const nested = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); const sql = generateSql(nested,'postgresql').sql; expect(sql.indexOf('ALTER TABLE')).toBeGreaterThan(sql.lastIndexOf('CREATE TABLE')) })
  it('omits invalid foreign keys instead of emitting database-rejected DDL', () => { const schema = inferSchema({ parents: [{ code: 'p' }], children: [{ id: 1, parent_code: 'p' }] }, 'data'); const source = schema.tables.find(table => table.name === 'children')!; const target = schema.tables.find(table => table.name === 'parents')!; schema.relationships.push({ id: 'invalid-rel', name: 'fk_invalid', sourceTableId: source.id, sourceColumnId: source.columns.find(column => column.name === 'parent_code')!.id, targetTableId: target.id, targetColumnId: target.columns.find(column => column.name === 'code')!.id, cardinality: 'one-to-many', provenance: source.provenance }); const result = generateSql(schema, 'postgresql'); expect(result.sql).not.toContain('ADD CONSTRAINT "fk_invalid"'); expect(result.warnings.join(' ')).toMatch(/non-unique target/i) })
  it('omits broken indexes and non-indexable MySQL JSON keys with explicit warnings', () => { const schema = inferSchema({ id: 1, payload: { mixed: true } }, 'events'); const table = schema.tables[0]; table.indexes.push({ id: 'bad', name: 'idx_bad', columnIds: ['missing'], unique: false }); const payload = addColumn(schema, table.id, { name: 'document_key', dataType: 'json', unique: true }); const result = generateSql(payload, 'mysql'); expect(result.sql).not.toContain('INDEX `idx_bad` ON'); expect(result.sql).not.toMatch(/`document_key` JSON UNIQUE/); expect(result.warnings.length).toBeGreaterThanOrEqual(2) })
  it('shortens generated identifiers deterministically within dialect limits', () => { const schema = inferSchema({ id: 1 }, 'this_is_an_extremely_long_table_name_that_will_force_a_generated_primary_key_identifier_to_be_shortened_safely'); const result = generateSql(schema, 'postgresql'); const constraint = result.sql.match(/CONSTRAINT "([^"]+)" PRIMARY KEY/)?.[1]; expect(new TextEncoder().encode(constraint ?? '').length).toBeLessThanOrEqual(63); expect(generateSql(schema, 'postgresql').sql).toBe(result.sql) })
})

describe('editing, analysis, and comparison', () => {
  it('keeps edits synchronized with generated SQL', () => { const base = inferSchema({ id: 1 }, 'users'); const renamed = renameTable(base, base.tables[0].id, 'members'); const withColumn = addColumn(renamed, renamed.tables[0].id, { name: 'handle', dataType: 'string' }); expect(generateSql(withColumn,'postgresql').sql).toContain('"members"'); expect(generateSql(withColumn,'postgresql').sql).toContain('"handle"') })
  it('detects and safely fixes a missing primary key without mutating input', () => { const schema = inferSchema({ id: 1 }, 'users'); schema.tables[0].columns.forEach(c => { c.primaryKey = false }); const issue = analyzeSchema(schema).find(i => i.code === 'STRUCT_MISSING_PRIMARY_KEY')!; expect(issue.severity).toBe('critical'); const fixed = applyAutoFix(schema, issue); expect(fixed.tables[0].columns.some(c => c.primaryKey)).toBe(true); expect(schema.tables[0].columns.some(c => c.primaryKey)).toBe(false) })
  it('detects foreign key index recommendations', () => { const schema = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); expect(analyzeSchema(schema).some(i => i.code === 'PERF_FK_INDEX')).toBe(true) })
  it('recognizes stable-ID table renames and column changes', () => { const before = inferSchema({ id: 1, name: 'Ada' }, 'users'); let after = renameTable(before, before.tables[0].id, 'members'); const name = after.tables[0].columns.find(c => c.name === 'name')!; after = updateColumn(after, after.tables[0].id, name.id, { nullable: true }); const diff = compareSchemas(before, after); expect(diff.some(c => c.kind === 'renamed' && c.entity === 'table')).toBe(true); expect(diff.some(c => c.kind === 'modified' && c.entity === 'column')).toBe(true) })
  it('detects relationship removals', () => { const before = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); const after = cloneSchema(before); after.relationships = []; expect(compareSchemas(before, after).some(c => c.entity === 'relationship' && c.kind === 'removed')).toBe(true) })
  it('records explicit user confirmation of an inferred relationship', () => { const schema = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); const confirmed = confirmRelationship(schema, schema.relationships[0].id); expect(confirmed.relationships[0].provenance.confirmed).toBe(true); expect(schema.relationships[0].provenance.confirmed).toBe(false) })
  it('can undo an automatically applied safe fix', () => { const schema = inferSchema({ id: 1 }, 'users'); schema.tables[0].columns.forEach(c => { c.primaryKey = false }); const issue = analyzeSchema(schema).find(i => i.autoFix)!; useAppStore.setState({ schema, past: [], future: [] }); useAppStore.getState().replaceSchema(applyAutoFix(schema, issue)); expect(useAppStore.getState().schema.tables[0].columns.some(c => c.primaryKey)).toBe(true); useAppStore.getState().undo(); expect(useAppStore.getState().schema.tables[0].columns.some(c => c.primaryKey)).toBe(false) })
  it('normalizes new primary-key columns and blocks deletion of the last column', () => { const base = inferSchema({ id: 1 }, 'users'); const withPk = addColumn(base, base.tables[0].id, { name: 'external_id', primaryKey: true, nullable: true, unique: false }); const added = withPk.tables[0].columns.find(column => column.name === 'external_id')!; expect(added).toMatchObject({ primaryKey: true, nullable: false, unique: true }); const single = inferSchema({ id: 1 }, 'one'); single.tables[0].columns = [single.tables[0].columns[0]]; expect(() => deleteColumn(single, single.tables[0].id, single.tables[0].columns[0].id)).toThrow(/at least one column/i) })
  it('requires relationships to reference a primary or unique key', () => { const schema = inferSchema({ parents: [{ id: 1, label: 'p' }], children: [{ id: 2, parent_label: 'p' }] }, 'root'); const source = schema.tables.find(table => table.name === 'children')!; const target = schema.tables.find(table => table.name === 'parents')!; expect(() => addRelationship(schema, source.id, source.columns.find(column => column.name === 'parent_label')!.id, target.id, target.columns.find(column => column.name === 'label')!.id)).toThrow(/primary key or unique/i) })
  it('marks edited inference metadata as a user decision and invalidates related explanations', () => { const schema = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); const relationship = schema.relationships[0]; const child = schema.tables.find(table => table.id === relationship.sourceTableId)!; const edited = updateColumn(schema, child.id, relationship.sourceColumnId, { dataType: 'integer' }); expect(edited.tables.find(table => table.id === child.id)!.columns.find(column => column.id === relationship.sourceColumnId)!.provenance.ruleId).toBe('USER_MODIFIED'); expect(edited.relationships[0].provenance.ruleId).toBe('INFERENCE_REVIEW_REQUIRED') })
  it('detects non-unique relationship targets and broken indexes', () => { const schema = inferSchema({ id: 1, code: 'a' }, 'parents'); const table = schema.tables[0]; table.indexes.push({ id: 'bad-index', name: 'bad', columnIds: ['missing'], unique: false }); schema.relationships.push({ id: 'self', name: 'bad_fk', sourceTableId: table.id, sourceColumnId: table.columns.find(column => column.name === 'code')!.id, targetTableId: table.id, targetColumnId: table.columns.find(column => column.name === 'code')!.id, cardinality: 'one-to-many', provenance: table.provenance }); const issues = analyzeSchema(schema); expect(issues.some(issue => issue.code === 'INDEX_BROKEN_REFERENCE')).toBe(true); expect(issues.some(issue => issue.code === 'REL_TARGET_NOT_UNIQUE')).toBe(true) })
  it('applies index fixes idempotently and compares defaults and indexes', () => { const schema = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); const issue = analyzeSchema(schema).find(item => item.autoFix?.type === 'add-foreign-key-index')!; const once = applyAutoFix(schema, issue); const twice = applyAutoFix(once, issue); expect(twice.tables.find(table => table.id === issue.tableId)!.indexes).toHaveLength(1); const changed = cloneSchema(once); changed.tables[0].columns[0].defaultValue = '42'; changed.tables[0].indexes.push({ id: 'extra-index', name: 'idx_extra', columnIds: [changed.tables[0].columns[0].id], unique: false }); const diff = compareSchemas(once, changed); expect(diff.some(change => change.entity === 'column' && change.kind === 'modified')).toBe(true); expect(diff.some(change => change.entity === 'index' && change.kind === 'added')).toBe(true) })
  it('rejects oversized pasted input before synchronous parsing', () => { useAppStore.setState({ jsonInput: ' '.repeat(MAX_JSON_INPUT_CHARS + 1), notice: undefined }); useAppStore.getState().generate(); expect(useAppStore.getState().notice?.kind).toBe('error'); expect(useAppStore.getState().notice?.message).toMatch(/5 MB practical browser limit/i) })
  it('cleans dependent references on deletion and makes table movement undoable', () => { const schema = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents'); const relationship = schema.relationships[0]; const child = schema.tables.find(table => table.id === relationship.sourceTableId)!; child.indexes.push({ id: 'fk-index', name: 'idx_child_parent', columnIds: [relationship.sourceColumnId], unique: false }); const withoutColumn = deleteColumn(schema, child.id, relationship.sourceColumnId); expect(withoutColumn.relationships).toHaveLength(0); expect(withoutColumn.tables.find(table => table.id === child.id)!.indexes).toHaveLength(0); expect(deleteRelationship(schema, relationship.id).relationships).toHaveLength(0); expect(deleteTable(schema, relationship.targetTableId).relationships).toHaveLength(0); const moved = updatePosition(schema, child.id, { x: 999, y: 777 }); useAppStore.setState({ schema, past: [], future: [] }); useAppStore.getState().replaceSchema(moved); expect(useAppStore.getState().schema.tables.find(table => table.id === child.id)?.position).toEqual({ x: 999, y: 777 }); useAppStore.getState().undo(); expect(useAppStore.getState().schema.tables.find(table => table.id === child.id)?.position).toEqual(child.position) })
})

describe('project serialization', () => {
  it('imports projects from the previous name and exports the current format without losing data', () => {
    const project = { ...useAppStore.getState().toProject(), schema: inferSchema({ id: 1, items: [{ value: 'x' }] }, 'orders'), snapshots: [] }
    const imported = deserializeProject(JSON.stringify({ ...project, format: 'schemasketch-project' }))
    expect(imported).toEqual({ ...project, format: 'schemagrid-project' })
    expect(JSON.parse(serializeProject(imported))).toEqual(imported)
  })
  it('round-trips schema and provenance metadata', () => { const schema = inferSchema({ id: 1, items: [{ value: 'x' }] }, 'orders'); const project: SchemaProject = { format:'schemagrid-project',formatVersion:1,id:'p1',name:'Test',jsonInput:'{}',schema,snapshots:[{id:'s1',name:'Initial',createdAt:new Date(0).toISOString(),schema:cloneSchema(schema)}],dialect:'postgresql',updatedAt:new Date(0).toISOString() }; const parsed = deserializeProject(serializeProject(project)); expect(parsed.schema.tables[1].provenance.jsonPath).toBe('$.items[]'); expect(parsed.snapshots).toHaveLength(1) })
  it('adds the default edge clearance when importing older diagram settings', () => { const schema = inferSchema({ id: 1 }, 'users'); const project = { format:'schemagrid-project',formatVersion:1,id:'p1',name:'Legacy',jsonInput:'{}',schema,snapshots:[],dialect:'postgresql',diagram:{layoutDirection:'horizontal',nodeSpacing:72,miniMap:'expanded',relationshipLabels:true,grid:true},updatedAt:new Date(0).toISOString() }; const diagram = deserializeProject(JSON.stringify(project)).diagram; expect(diagram?.edgeClearance).toBe(24); expect(diagram).not.toHaveProperty('miniMap') })
  it('rejects incompatible imports', () => { expect(() => deserializeProject('{"format":"other"}')).toThrow(/Invalid SchemaGrid project/) })
  it('rejects corrupted nested schema data', () => { expect(() => deserializeProject(JSON.stringify({ format:'schemagrid-project',formatVersion:1,id:'p',name:'Broken',jsonInput:'{}',schema:{version:1,tables:[{id:'x'}],relationships:[]},snapshots:[],dialect:'postgresql',updatedAt:'now' }))).toThrow(/Invalid SchemaGrid project/) })
  it('rejects structurally valid projects with broken relationship endpoints', () => { const schema = inferSchema({ id: 1 }, 'users'); schema.relationships.push({ id: 'broken', name: 'broken', sourceTableId: schema.tables[0].id, sourceColumnId: 'missing', targetTableId: schema.tables[0].id, targetColumnId: schema.tables[0].columns[0].id, cardinality: 'one-to-many', provenance: schema.tables[0].provenance }); const project: SchemaProject = { format:'schemagrid-project',formatVersion:1,id:'p',name:'Broken refs',jsonInput:'{}',schema,snapshots:[],dialect:'postgresql',updatedAt:new Date(0).toISOString() }; expect(() => deserializeProject(serializeProject(project))).toThrow(/broken endpoint/i) })
})

describe('professional ERD layout', () => {
  it('lays out the same graph deterministically without mutating its schema semantics', async () => {
    const schema = crossingFixture(); const original = cloneSchema(schema)
    const [first, second] = await Promise.all([layoutSchema(schema, 'horizontal', 72), layoutSchema(schema, 'horizontal', 72)])
    expect(first.tables.map(table => table.position)).toEqual(second.tables.map(table => table.position))
    expect(schema).toEqual(original)
    expect(first.tables.map(({ position: _position, ...table }) => table)).toEqual(original.tables.map(({ position: _position, ...table }) => table))
    expect(first.relationships).toEqual(original.relationships)
  })

  it('supports horizontal and vertical layouts, disconnected components, and cycles', async () => {
    const schema = crossingFixture()
    const [anchor, bravo, charlie] = schema.tables
    schema.relationships.push({ ...schema.relationships[0], id: 'cycle-edge', name: 'fk_cycle', sourceTableId: charlie.id, sourceColumnId: charlie.columns[0].id, targetTableId: anchor.id, targetColumnId: anchor.columns[0].id })
    const disconnected = addTable(schema, 'standalone')
    const horizontal = await layoutSchema(disconnected, 'horizontal', 72)
    const vertical = await layoutSchema(disconnected, 'vertical', 72)
    const spread = (items: typeof horizontal.tables, axis: 'x'|'y') => Math.max(...items.map(table => table.position[axis])) - Math.min(...items.map(table => table.position[axis]))
    expect(spread(horizontal.tables, 'x')).toBeGreaterThan(spread(horizontal.tables, 'y'))
    expect(spread(vertical.tables, 'y')).toBeGreaterThan(spread(vertical.tables, 'x'))
    expect(new Set(horizontal.tables.map(table => `${table.position.x}:${table.position.y}`)).size).toBe(horizontal.tables.length)
    expect(horizontal.tables.every(table => Number.isFinite(table.position.x) && Number.isFinite(table.position.y))).toBe(true)
    expect(bravo.position).toEqual({ x: 0, y: 320 })
  })

  it('reduces representative straight-line crossings and maps relationship endpoints to real columns', async () => {
    const schema = crossingFixture()
    expect(centerLineCrossings(schema)).toBe(1)
    const laidOut = await layoutSchema(schema, 'horizontal', 72)
    expect(centerLineCrossings(laidOut)).toBeLessThan(centerLineCrossings(schema))
    const relationship = schema.relationships[0]
    expect(relationshipHandleIds(relationship.sourceColumnId, relationship.targetColumnId, 'horizontal')).toEqual({ sourceHandle: `${relationship.sourceColumnId}:source-right`, targetHandle: `${relationship.targetColumnId}:target-left` })
    expect(relationshipHandleIds(relationship.sourceColumnId, relationship.targetColumnId, 'vertical')).toEqual({ sourceHandle: `${relationship.sourceColumnId}:source-bottom`, targetHandle: `${relationship.targetColumnId}:target-top` })
  })

  it('keeps manual positions intact when changing view preferences and persists those preferences', () => {
    const schema = crossingFixture(); const before = schema.tables.map(table => table.position)
    useAppStore.setState({ schema, diagram: { layoutDirection: 'horizontal', nodeSpacing: 72, edgeClearance: 40, relationshipLabels: true, grid: true } })
    useAppStore.getState().setDiagram({ layoutDirection: 'vertical', relationshipLabels: false })
    expect(useAppStore.getState().schema.tables.map(table => table.position)).toEqual(before)
    const project = useAppStore.getState().toProject()
    const restored = deserializeProject(serializeProject(project))
    expect(restored.diagram).toMatchObject({ layoutDirection: 'vertical', relationshipLabels: false, nodeSpacing: 72 })
  })

  it('keeps SQL synchronized when a relationship is removed', () => {
    const schema = inferSchema({ id: 1, children: [{ id: 2 }] }, 'parents')
    const relationship = schema.relationships[0]
    expect(generateSql(schema, 'postgresql').sql).toContain(`CONSTRAINT "${relationship.name}"`)
    expect(generateSql(deleteRelationship(schema, relationship.id), 'postgresql').sql).not.toContain(`CONSTRAINT "${relationship.name}"`)
  })

  it('routes edges as right-angle paths outside expanded table obstacles', () => {
    const obstacle = { id: 'middle', x: 260, y: 50, width: 160, height: 120 }
    const route = buildOrthogonalRoute({ source: { x: 100, y: 100 }, target: { x: 580, y: 120 }, direction: 'horizontal', clearance: 32, slots: { source: 0, target: 0, corridor: 0 }, obstacles: [obstacle] })
    expect(routeIntersectsObstacles(route.points, [obstacle], 32)).toBe(false)
    route.points.slice(1).forEach((point, index) => expect(point.x === route.points[index].x || point.y === route.points[index].y).toBe(true))
    expect(roundedOrthogonalPath(route.points)).toMatch(/^M .* Q /)
  })

  it('uses a short local corridor instead of a graph-boundary detour', () => {
    const obstacles = [
      { id: 'middle', x: 260, y: 50, width: 160, height: 120 },
      { id: 'far-above', x: 300, y: -1800, width: 160, height: 100 },
      { id: 'far-below', x: 300, y: 1900, width: 160, height: 100 },
    ]
    const route = buildOrthogonalRoute({ source: { x: 100, y: 100 }, target: { x: 580, y: 120 }, sourceSide: 'right', targetSide: 'left', clearance: 24, slots: { source: 0, target: 0, corridor: 0 }, obstacles })
    const metrics = routeMetrics(route.points, obstacles, 24)
    expect(metrics).toMatchObject({ nodeIntersections: 0 })
    expect(metrics.totalLength).toBe(648)
    expect(metrics.totalLength).toBeLessThan(4328 * .2)
    expect(metrics.bends).toBeLessThanOrEqual(4)
    expect(Math.max(...route.points.map(point => Math.abs(point.y)))).toBeLessThan(500)
  })

  it('selects the nearest-facing table sides deterministically', () => {
    const schema = crossingFixture(); const relationship = schema.relationships[0]
    const first = relationshipAnchorSides(schema.relationships, schema.tables)
    const second = relationshipAnchorSides(schema.relationships, schema.tables)
    expect(first.get(relationship.id)).toEqual({ source: 'right', target: 'left' })
    expect(second).toEqual(first)
  })

  it('keeps a self-referencing table as an obstacle so its loop routes outside the body', () => {
    const schema = inferSchema({ id: 1 }, 'employees'); const table = schema.tables[0]
    expect(routingObstacles(schema.tables, [table.id, table.id])).toHaveLength(1)
  })

  it('assigns distinct endpoint and corridor offsets to sibling relationships', () => {
    let schema = inferSchema({ id: 1 }, 'parents')
    schema = addTable(schema, 'first_child'); schema = addTable(schema, 'second_child')
    const [parent, first, second] = schema.tables
    schema = addRelationship(schema, parent.id, parent.columns[0].id, first.id, first.columns[0].id)
    schema = addRelationship(schema, parent.id, parent.columns[0].id, second.id, second.columns[0].id)
    const slots = relationshipRouteSlots(schema.relationships, schema.tables, 'horizontal')
    expect(new Set(schema.relationships.map(relationship => slots.get(relationship.id)?.source)).size).toBe(2)
    expect(schema.relationships.map(relationship => relationshipHandleIds(relationship.sourceColumnId, relationship.targetColumnId, 'horizontal', relationship.id).sourceHandle)).toEqual(schema.relationships.map(relationship => `${relationship.sourceColumnId}:source-right:${relationship.id}`))
  })
})
