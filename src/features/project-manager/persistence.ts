import { DBSchema, IDBPDatabase, openDB } from 'idb'
import { z } from 'zod'
import { SchemaProject } from '../../models/schema'

interface AutosaveRecord { id: 'working'; project: SchemaProject }
interface GridDB extends DBSchema { projects: { key: string; value: SchemaProject; indexes: { 'by-updated': string } }; autosave: { key: string; value: SchemaProject | AutosaveRecord } }
let dbPromise: Promise<IDBPDatabase<GridDB>> | undefined
// Keep the original storage name so the rebrand preserves projects already saved on this origin.
const getDb = () => dbPromise ??= openDB<GridDB>('schemasketch', 1, { upgrade(db) { const store = db.createObjectStore('projects', { keyPath: 'id' }); store.createIndex('by-updated', 'updatedAt'); db.createObjectStore('autosave', { keyPath: 'id' }) } })
const currentProject = (project: SchemaProject): SchemaProject => ({ ...project, format: 'schemagrid-project' })
export const saveProject = async (project: SchemaProject) => (await getDb()).put('projects', project)
export const autosaveProject = async (project: SchemaProject) => (await getDb()).put('autosave', { id: 'working', project })
export const loadAutosave = async () => { const saved = await (await getDb()).get('autosave', 'working'); if (!saved) return undefined; if ('project' in saved) return currentProject(saved.project); return currentProject(saved.id === 'working' ? { ...saved, id: crypto.randomUUID() } : saved) }
export const listProjects = async () => (await (await getDb()).getAllFromIndex('projects', 'by-updated')).map(currentProject)
export const deleteProject = async (id: string) => (await getDb()).delete('projects', id)

// Imported collections are validated element by element and rejected at the first invalid element or
// when too long. z.array() validates every element and records an issue for each, so a crafted 10 MB
// file of invalid elements took 1.7–3.8 GB of memory before reporting its first error (GHSA-mrhx-c7xc-m3w5).
const list = <T extends z.ZodTypeAny>(item: T, max = Infinity) => z.unknown().transform((value, ctx): z.output<T>[] => {
  if (!Array.isArray(value)) { ctx.addIssue({ code:z.ZodIssueCode.invalid_type, expected:z.ZodParsedType.array, received:z.getParsedType(value) }); return z.NEVER }
  if (value.length > max) { ctx.addIssue({ code:z.ZodIssueCode.too_big, maximum:max, type:'array', inclusive:true, exact:false }); return z.NEVER }
  const items: z.output<T>[] = []
  for (const [index, element] of value.entries()) { const result = item.safeParse(element); if (!result.success) { for (const issue of result.error.issues) ctx.addIssue({ ...issue, path:[index, ...issue.path] }); return z.NEVER } items.push(result.data) }
  return items
})
const provenanceShape = z.object({ jsonPath:z.string(), ruleId:z.string(), reason:z.string(), explanation:z.string(), confidence:z.enum(['high','medium','low']), warnings:list(z.string()), alternatives:list(z.string()), confirmed:z.boolean() })
const columnShape = z.object({ id:z.string(), name:z.string(), dataType:z.enum(['string','text','integer','bigint','decimal','boolean','date','datetime','json']), nullable:z.boolean(), unique:z.boolean(), primaryKey:z.boolean(), defaultValue:z.string().optional(), synthetic:z.boolean().optional(), provenance:provenanceShape })
const tableShape = z.object({ id:z.string(), name:z.string(), columns:list(columnShape), indexes:list(z.object({ id:z.string(), name:z.string(), columnIds:list(z.string()), unique:z.boolean() })), position:z.object({ x:z.number().finite(), y:z.number().finite() }), provenance:provenanceShape })
const relationshipShape = z.object({ id:z.string(), name:z.string(), sourceTableId:z.string(), sourceColumnId:z.string(), targetTableId:z.string(), targetColumnId:z.string(), cardinality:z.enum(['one-to-one','one-to-many','many-to-many']), provenance:provenanceShape })
const schemaShape = z.object({ version:z.literal(1), id:z.string(), name:z.string(), tables:list(tableShape), relationships:list(relationshipShape), warnings:list(z.object({ code:z.string(), message:z.string(), jsonPath:z.string().optional() })), metadata:z.object({ createdAt:z.string(), updatedAt:z.string(), sourceHash:z.string() }) })
const snapshotShape = z.object({ id:z.string(), name:z.string(), createdAt:z.string(), schema:schemaShape })
const diagramShape = z.object({ layoutDirection:z.enum(['horizontal','vertical','balanced']), nodeSpacing:z.number().finite().min(40).max(200), edgeClearance:z.number().finite().min(12).max(80).default(24), relationshipLabels:z.boolean(), grid:z.boolean(), viewport:z.object({ x:z.number().finite(), y:z.number().finite(), zoom:z.number().finite().min(.1).max(4) }).optional() })
const projectShape = z.object({ format: z.enum(['schemagrid-project', 'schemasketch-project']).transform(() => 'schemagrid-project' as const), formatVersion: z.literal(1), id: z.string().min(1), name: z.string(), jsonInput: z.string(), schema: schemaShape, snapshots: list(snapshotShape, 100), dialect: z.enum(['postgresql','mysql']), diagram:diagramShape.optional(), updatedAt: z.string() })
export const MAX_PROJECT_IMPORT_BYTES = 10_000_000
function assertSchemaIntegrity(schema: SchemaProject['schema'], label: string) {
  const tableIds = new Set<string>(); const tableNames = new Set<string>(); const columnIds = new Set<string>()
  for (const table of schema.tables) {
    if (!table.id || !table.name) throw new Error(`Invalid SchemaGrid project: table IDs and names must not be empty in ${label}.`)
    if (tableIds.has(table.id)) throw new Error(`Invalid SchemaGrid project: duplicate table ID in ${label}.`)
    if (tableNames.has(table.name.toLowerCase())) throw new Error(`Invalid SchemaGrid project: duplicate table name “${table.name}” in ${label}.`)
    tableIds.add(table.id); tableNames.add(table.name.toLowerCase())
    const names = new Set<string>()
    for (const column of table.columns) {
      if (!column.id || !column.name) throw new Error(`Invalid SchemaGrid project: column IDs and names must not be empty in ${label}.`)
      if (columnIds.has(column.id)) throw new Error(`Invalid SchemaGrid project: duplicate column ID in ${label}.`)
      if (names.has(column.name.toLowerCase())) throw new Error(`Invalid SchemaGrid project: duplicate column “${column.name}” in ${label}.`)
      columnIds.add(column.id); names.add(column.name.toLowerCase())
    }
    for (const index of table.indexes) if (!index.columnIds.length || index.columnIds.some(id => !table.columns.some(column => column.id === id))) throw new Error(`Invalid SchemaGrid project: index “${index.name}” has a broken column reference in ${label}.`)
  }
  const relationshipIds = new Set<string>()
  for (const relationship of schema.relationships) {
    if (relationshipIds.has(relationship.id)) throw new Error(`Invalid SchemaGrid project: duplicate relationship ID in ${label}.`)
    relationshipIds.add(relationship.id)
    const source = schema.tables.find(table => table.id === relationship.sourceTableId); const target = schema.tables.find(table => table.id === relationship.targetTableId)
    if (!source?.columns.some(column => column.id === relationship.sourceColumnId) || !target?.columns.some(column => column.id === relationship.targetColumnId)) throw new Error(`Invalid SchemaGrid project: relationship “${relationship.name}” has a broken endpoint in ${label}.`)
  }
}
export function deserializeProject(text: string): SchemaProject { if (new TextEncoder().encode(text).length > MAX_PROJECT_IMPORT_BYTES) throw new Error('Invalid SchemaGrid project: file exceeds the 10 MB import limit.'); let parsed: unknown; try { parsed = JSON.parse(text) } catch { throw new Error('Invalid SchemaGrid project: file is not valid JSON.') } const result = projectShape.safeParse(parsed); if (!result.success) throw new Error(`Invalid SchemaGrid project: ${result.error.issues[0]?.path.join('.') || 'root'} ${result.error.issues[0]?.message ?? 'unknown format'}`); assertSchemaIntegrity(result.data.schema, 'current schema'); result.data.snapshots.forEach((snapshot, index) => assertSchemaIntegrity(snapshot.schema, `snapshot ${index + 1}`)); return result.data }
export const serializeProject = (project: SchemaProject) => JSON.stringify(currentProject(project), null, 2)
