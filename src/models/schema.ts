export type DataType = 'string' | 'text' | 'integer' | 'bigint' | 'decimal' | 'boolean' | 'date' | 'datetime' | 'json'
export type Cardinality = 'one-to-one' | 'one-to-many' | 'many-to-many'
export type Confidence = 'high' | 'medium' | 'low'
export type Severity = 'critical' | 'warning' | 'information'

export interface Provenance {
  jsonPath: string
  ruleId: string
  reason: string
  explanation: string
  confidence: Confidence
  warnings: string[]
  alternatives: string[]
  confirmed: boolean
}

export interface Column {
  id: string
  name: string
  dataType: DataType
  nullable: boolean
  unique: boolean
  primaryKey: boolean
  defaultValue?: string
  synthetic?: boolean
  provenance: Provenance
}

export interface Table {
  id: string
  name: string
  columns: Column[]
  indexes: Array<{ id: string; name: string; columnIds: string[]; unique: boolean }>
  position: { x: number; y: number }
  provenance: Provenance
}

export interface Relationship {
  id: string
  name: string
  sourceTableId: string
  sourceColumnId: string
  targetTableId: string
  targetColumnId: string
  cardinality: Cardinality
  provenance: Provenance
}

export interface SchemaWarning { code: string; message: string; jsonPath?: string }

export interface DatabaseSchema {
  version: 1
  id: string
  name: string
  tables: Table[]
  relationships: Relationship[]
  warnings: SchemaWarning[]
  metadata: { createdAt: string; updatedAt: string; sourceHash: string }
}

export interface SchemaSnapshot { id: string; name: string; createdAt: string; schema: DatabaseSchema }

export type LayoutDirection = 'horizontal' | 'vertical' | 'balanced'
export interface DiagramSettings {
  layoutDirection: LayoutDirection
  nodeSpacing: number
  edgeClearance: number
  relationshipLabels: boolean
  grid: boolean
  viewport?: { x: number; y: number; zoom: number }
}

export const defaultDiagramSettings = (): DiagramSettings => ({
  layoutDirection: 'balanced',
  nodeSpacing: 88,
  edgeClearance: 24,
  relationshipLabels: true,
  grid: true,
})

export interface SchemaProject {
  format: 'schemagrid-project'
  formatVersion: 1
  id: string
  name: string
  jsonInput: string
  schema: DatabaseSchema
  snapshots: SchemaSnapshot[]
  dialect: 'postgresql' | 'mysql'
  diagram?: DiagramSettings
  updatedAt: string
}

export interface AnalysisIssue {
  id: string
  code: string
  severity: Severity
  title: string
  explanation: string
  recommendation: string
  tableId?: string
  columnId?: string
  autoFix?: { type: 'add-primary-key' | 'align-foreign-key-type' | 'add-foreign-key-index'; payload: Record<string, string> }
}

export const cloneSchema = (schema: DatabaseSchema): DatabaseSchema => structuredClone(schema)

/** Whether a foreign key may reference this column on its own: it must be unique by itself, i.e. the
 * table's only primary-key column, or a unique column. A member of a composite primary key is not. */
export const referenceableAlone = (table: Table, column: Column) => column.primaryKey ? table.columns.filter(item => item.primaryKey).length === 1 : column.unique

export const makeId = (prefix: string, seed: string): string => {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619)
  return `${prefix}_${(hash >>> 0).toString(36)}`
}

export const emptyProvenance = (path = '$', ruleId = 'USER_CREATED'): Provenance => ({
  jsonPath: path,
  ruleId,
  reason: 'Created by the user.',
  explanation: 'This element was added manually in the schema editor.',
  confidence: 'high', warnings: [], alternatives: [], confirmed: true,
})

export const createEmptySchema = (name = 'Untitled schema'): DatabaseSchema => {
  const now = new Date().toISOString()
  return { version: 1, id: crypto.randomUUID(), name, tables: [], relationships: [], warnings: [], metadata: { createdAt: now, updatedAt: now, sourceHash: '' } }
}
