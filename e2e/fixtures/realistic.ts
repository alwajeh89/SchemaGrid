import type { Column, DataType, Relationship, SchemaProject, Table } from '../../src/models/schema'

/** Explicit, deterministic FK models used for visual verification and geometry tests.
 * Table names are realistic but nothing in the application special-cases them. */
type ColumnSpec = string | [name: string, type: DataType, nullable?: boolean]
type TableSpec = { name: string; columns: ColumnSpec[]; references?: Record<string, string> }

const provenance = { jsonPath: '$', ruleId: 'USER_CREATED', reason: 'Explicit fixture.', explanation: 'Deterministic relationship fixture.', confidence: 'high' as const, warnings: [], alternatives: [], confirmed: true }
const timestamp = '2026-10-21T00:00:00Z'

function typeOf(name: string): DataType {
  if (name === 'id' || name.endsWith('_id')) return 'bigint'
  if (name.endsWith('_at')) return 'datetime'
  if (name.endsWith('_on') || name.endsWith('_date')) return 'date'
  if (['active', 'enabled', 'primary'].includes(name)) return 'boolean'
  if (['total', 'amount', 'price', 'unit_price'].includes(name)) return 'decimal'
  if (['quantity', 'priority', 'item_index', 'rating'].includes(name)) return 'integer'
  return 'string'
}

export function buildProject(id: string, name: string, specs: TableSpec[]): SchemaProject {
  const tables: Table[] = specs.map((spec, index) => ({
    id: spec.name, name: spec.name, indexes: [], provenance, position: { x: (index % 6) * 420, y: Math.floor(index / 6) * 360 },
    columns: spec.columns.map((item): Column => {
      const [columnName, dataType, nullable] = typeof item === 'string' ? [item, typeOf(item), false] : [item[0], item[1], item[2] ?? false]
      return { id: `${spec.name}.${columnName}`, name: columnName, dataType, nullable, primaryKey: columnName === 'id', unique: columnName === 'id', provenance }
    }),
  }))
  const relationships: Relationship[] = specs.flatMap(spec => Object.entries(spec.references ?? {}).map(([column, target]) => ({
    id: `fk_${spec.name}_${column}`, name: `fk_${spec.name}_${column}`, sourceTableId: spec.name, sourceColumnId: `${spec.name}.${column}`,
    targetTableId: target, targetColumnId: `${target}.id`, cardinality: 'one-to-many' as const, provenance,
  })))
  return { format: 'schemagrid-project', formatVersion: 1, id, name, jsonInput: '{}', dialect: 'postgresql', snapshots: [], updatedAt: timestamp,
    diagram: { layoutDirection: 'balanced', nodeSpacing: 88, edgeClearance: 24, relationshipLabels: true, grid: true },
    schema: { version: 1, id: `${id}-schema`, name, tables, relationships, warnings: [], metadata: { createdAt: timestamp, updatedAt: timestamp, sourceHash: id } } }
}

/** Case A: five tables. */
export const blogProject = () => buildProject('fixture-blog', 'Blog · 5 tables', [
  { name: 'authors', columns: ['id', 'name', 'email', 'created_at'] },
  { name: 'posts', columns: ['id', 'author_id', 'title', 'published_at'], references: { author_id: 'authors' } },
  { name: 'comments', columns: ['id', 'post_id', 'author_id', 'body', 'created_at'], references: { post_id: 'posts', author_id: 'authors' } },
  { name: 'tags', columns: ['id', 'name'] },
  { name: 'post_tags', columns: ['id', 'post_id', 'tag_id'], references: { post_id: 'posts', tag_id: 'tags' } },
])

/** Case B: ten-table e-commerce model. */
export const commerceProject = () => buildProject('fixture-commerce', 'Commerce · 10 tables', [
  { name: 'customers', columns: ['id', 'email', 'name', 'created_at'] },
  { name: 'addresses', columns: ['id', 'customer_id', 'line1', 'city', 'country', 'primary'], references: { customer_id: 'customers' } },
  { name: 'orders', columns: ['id', 'customer_id', ['shipping_address_id', 'bigint', true], 'status', 'total', 'ordered_at'], references: { customer_id: 'customers', shipping_address_id: 'addresses' } },
  { name: 'order_items', columns: ['id', 'order_id', 'product_id', 'quantity', 'unit_price'], references: { order_id: 'orders', product_id: 'products' } },
  { name: 'products', columns: ['id', 'category_id', 'sku', 'name', 'price'], references: { category_id: 'categories' } },
  { name: 'categories', columns: ['id', ['parent_id', 'bigint', true], 'name'], references: { parent_id: 'categories' } },
  { name: 'reviews', columns: ['id', 'product_id', 'customer_id', 'rating', 'body'], references: { product_id: 'products', customer_id: 'customers' } },
  { name: 'payments', columns: ['id', 'order_id', 'amount', 'paid_at'], references: { order_id: 'orders' } },
  { name: 'shipments', columns: ['id', 'order_id', 'carrier', 'shipped_at'], references: { order_id: 'orders' } },
  { name: 'wishlists', columns: ['id', 'customer_id', 'product_id', 'created_at'], references: { customer_id: 'customers', product_id: 'products' } },
])

/** Case C/D: 24-table relationship-heavy SaaS model. organization.id is
 * referenced by fourteen tables; users.id by seven. */
export const saasProject = () => buildProject('fixture-saas', 'SaaS platform · 24 tables', [
  { name: 'organization', columns: ['enabled', 'founded_on', 'id', 'name'] },
  { name: 'users', columns: ['id', 'organization_id', 'email', 'name', 'created_at'], references: { organization_id: 'organization' } },
  { name: 'teams', columns: ['id', 'organization_id', 'name'], references: { organization_id: 'organization' } },
  { name: 'team_members', columns: ['id', 'team_id', 'user_id', 'role'], references: { team_id: 'teams', user_id: 'users' } },
  { name: 'projects', columns: ['id', 'organization_id', ['owner_id', 'bigint', true], 'name', 'status'], references: { organization_id: 'organization', owner_id: 'users' } },
  { name: 'tasks', columns: ['id', 'project_id', ['assignee_id', 'bigint', true], 'title', 'due_date'], references: { project_id: 'projects', assignee_id: 'users' } },
  { name: 'comments', columns: ['id', 'task_id', 'author_id', 'body', 'created_at'], references: { task_id: 'tasks', author_id: 'users' } },
  { name: 'suppliers', columns: ['active', 'created_at', 'description', 'id', 'name', 'organization_id'], references: { organization_id: 'organization' } },
  { name: 'contracts', columns: ['id', 'supplier_id', ['organization_id', 'bigint', true], 'renewal_date', 'priority', 'item_index'], references: { supplier_id: 'suppliers', organization_id: 'organization' } },
  { name: 'integration_configs', columns: ['active', 'created_at', 'description', 'id', 'name', 'organization_id', 'provider', 'settings'], references: { organization_id: 'organization' } },
  { name: 'audit_events', columns: ['id', 'organization_id', ['user_id', 'bigint', true], 'action', 'created_at'], references: { organization_id: 'organization', user_id: 'users' } },
  { name: 'customers', columns: ['id', 'organization_id', 'name', 'email'], references: { organization_id: 'organization' } },
  { name: 'invoices', columns: ['id', 'organization_id', 'customer_id', 'total', 'issued_on'], references: { organization_id: 'organization', customer_id: 'customers' } },
  { name: 'invoice_lines', columns: ['id', 'invoice_id', 'product_id', 'quantity', 'amount'], references: { invoice_id: 'invoices', product_id: 'products' } },
  { name: 'products', columns: ['id', 'organization_id', 'sku', 'name', 'price'], references: { organization_id: 'organization' } },
  { name: 'plans', columns: ['id', 'name', 'price'] },
  { name: 'subscriptions', columns: ['id', 'customer_id', 'plan_id', 'started_on'], references: { customer_id: 'customers', plan_id: 'plans' } },
  { name: 'payments', columns: ['id', 'invoice_id', 'amount', 'paid_at'], references: { invoice_id: 'invoices' } },
  { name: 'api_keys', columns: ['id', 'organization_id', 'user_id', 'prefix', 'created_at'], references: { organization_id: 'organization', user_id: 'users' } },
  { name: 'webhooks', columns: ['id', 'integration_config_id', 'url', 'active'], references: { integration_config_id: 'integration_configs' } },
  { name: 'departments', columns: ['id', 'organization_id', 'name'], references: { organization_id: 'organization' } },
  { name: 'employees', columns: ['id', 'department_id', 'user_id', 'title'], references: { department_id: 'departments', user_id: 'users' } },
  { name: 'locations', columns: ['id', 'organization_id', 'city', 'country'], references: { organization_id: 'organization' } },
  { name: 'tags', columns: ['id', ['organization_id', 'bigint', true], 'name'], references: { organization_id: 'organization' } },
])
