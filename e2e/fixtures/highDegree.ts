import type { Column, SchemaProject } from '../../src/models/schema'

/** Tight left-side case: one nearby FK above the key, the remaining FKs below it. */
export function organizationScreenshotProject(degree: number, gap = 148): SchemaProject {
  const project = organizationProject(degree, true)
  project.id = `organization-screenshot-${degree}-${gap}`
  project.schema.tables[0].position = { x: 304 + gap, y: 160 }
  project.schema.tables.slice(1).forEach((table, index) => { table.position = { x: 0, y: index * 320 } })
  return project
}

/** Explicit FK model matching the supplied four-row organization table. */
export function organizationProject(degree: number, sameSide = false): SchemaProject {
  const provenance = { jsonPath: '$', ruleId: 'USER_CREATED', reason: 'Explicit high-degree fixture.', explanation: 'Independent foreign keys reference organization.id.', confidence: 'high' as const, warnings: [], alternatives: [], confirmed: true }
  const column = (table: string, name: string, index: number): Column => ({ id: `${table}:${name}`, name, dataType: name === 'id' || name === 'organization_id' ? 'bigint' : name === 'enabled' ? 'boolean' : name === 'founded_on' ? 'date' : 'string', nullable: name === 'organization_id' && index % 3 === 0, primaryKey: name === 'id', unique: name === 'id', provenance })
  const centerY = 180 + degree * 170
  const organization = { id: 'organization', name: 'organization', position: { x: 700, y: centerY }, indexes: [], provenance, columns: ['enabled', 'founded_on', 'id', 'name'].map(name => column('organization', name, 0)) }
  const children = Array.from({ length: degree }, (_, index) => {
    const side = sameSide ? 1 : index % 2
    const localIndex = sameSide ? index : Math.floor(index / 2)
    const sideCount = sameSide ? degree : side ? Math.floor(degree / 2) : Math.ceil(degree / 2)
    const id = `dependent_${String(index).padStart(2, '0')}`
    return { id, name: ['integration_configs', 'suppliers', 'memberships', 'projects', 'audit_events'][index] ?? id, position: { x: side ? 1300 : 100, y: centerY - 96 + (localIndex - (sideCount - 1) / 2) * 340 }, indexes: [], provenance, columns: ['id', 'enabled', 'created_at', 'description', 'name', 'organization_id', 'item_index'].map(name => column(id, name, index)) }
  })
  const timestamp = '2026-10-15T00:00:00Z'
  return { format: 'schemagrid-project', formatVersion: 1, id: `organization-${degree}-${sameSide ? 'same' : 'split'}`, name: `Organization · ${degree} references`, jsonInput: '{}', dialect: 'postgresql', snapshots: [], updatedAt: timestamp, diagram: { layoutDirection: 'balanced', nodeSpacing: 88, edgeClearance: 24, relationshipLabels: true, grid: true }, schema: { version: 1, id: `organization-schema-${degree}`, name: 'Organization', tables: [organization, ...children], relationships: children.map((table, index) => ({ id: `org_fk_${String(index).padStart(2, '0')}`, name: `fk_${table.name}_organization`, sourceTableId: table.id, sourceColumnId: `${table.id}:organization_id`, targetTableId: organization.id, targetColumnId: 'organization:id', cardinality: 'one-to-many', provenance })), warnings: [], metadata: { createdAt: timestamp, updatedAt: timestamp, sourceHash: 'explicit-high-degree' } } }
}
