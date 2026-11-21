import { create } from 'zustand'
import { DatabaseSchema, DiagramSettings, SchemaProject, SchemaSnapshot, cloneSchema, createEmptySchema, defaultDiagramSettings } from '../models/schema'
import { Dialect } from '../features/sql-generator/generate'
import { examples } from '../examples'
import { inferSchema } from '../features/schema-inference/infer'
import type { GeometryDiagnostics, InteractionOrigin } from '../features/erd-editor/geometry'

type WorkspaceTab = 'design' | 'explain' | 'compare' | 'analyze'
interface State {
  projectId: string; projectName: string; jsonInput: string; schema: DatabaseSchema; dialect: Dialect; snapshots: SchemaSnapshot[]; diagram: DiagramSettings
  selectedTableId?: string; selectedRelationshipId?: string; activeTab: WorkspaceTab; started: boolean
  past: DatabaseSchema[]; future: DatabaseSchema[]; notice?: { kind: 'success'|'error'|'info'; message: string }
  interactionOrigin: InteractionOrigin; layoutPending: boolean; layoutDiagnostics?: GeometryDiagnostics
  // Presentation lifecycle only. Saved projects retain their existing viewport format.
  cameraGeneration: number
  diagramExportBusy: boolean; focusMode: boolean
  setStarted(v: boolean): void; setJsonInput(v: string): void; setProjectName(v: string): void; setDialect(v: Dialect): void; setDiagram(v: Partial<DiagramSettings>): void
  setActiveTab(v: WorkspaceTab): void; setFocusMode(v: boolean): void; selectTable(id?: string): void; selectRelationship(id?: string): void
  replaceSchema(schema: DatabaseSchema, history?: boolean, origin?: InteractionOrigin): void; generate(rootName?: string): void; loadExample(id: string): void
  beginLayout(origin: InteractionOrigin): void; setInteractionOrigin(origin: InteractionOrigin): void
  newProject(): void; loadProject(project: SchemaProject): void; snapshot(name?: string): void; addSnapshot(snapshot: SchemaSnapshot): void; undo(): void; redo(): void
  notify(kind: 'success'|'error'|'info', message: string): void; clearNotice(): void; toProject(working?: boolean): SchemaProject
}

const firstExample = examples[0]
const initialJson = JSON.stringify(firstExample.data, null, 2)
const initialSchema = createEmptySchema()
export const MAX_JSON_INPUT_CHARS = 5_000_000

function arrangeNewSchema(schema: DatabaseSchema, origin: 'INITIAL_GENERATION' | 'PROJECT_RESTORE' = 'INITIAL_GENERATION') {
  const settings = useAppStore.getState().diagram
  void import('../features/erd-editor/geometry').then(module => {
    const options = { direction: settings.layoutDirection, spacing: settings.nodeSpacing, clearance: settings.edgeClearance }
    return origin === 'PROJECT_RESTORE' ? module.repairGeometry(schema, options, origin) : module.layoutAndRepair(schema, options, origin)
  }).then(result => {
    // A new generation may finish after the user has already edited or opened another model.
    if (useAppStore.getState().schema !== schema) return
    useAppStore.setState(state => ({ schema: result.schema, layoutPending: false, layoutDiagnostics: result.diagnostics, diagram: { ...state.diagram, viewport: origin === 'PROJECT_RESTORE' ? state.diagram.viewport : undefined } }))
  }).catch(() => { if(useAppStore.getState().schema !== schema) return; useAppStore.setState({ layoutPending: false }); useAppStore.getState().notify('error', 'Automatic diagram preparation failed. Details are available in Routing diagnostics.') })
}

export const useAppStore = create<State>((set, get) => ({
  projectId: crypto.randomUUID(), projectName: 'Untitled project', jsonInput: initialJson, schema: initialSchema, dialect: 'postgresql', snapshots: [], diagram: defaultDiagramSettings(), activeTab: 'design', focusMode: false, started: false, past: [], future: [], interactionOrigin: 'PROGRAMMATIC_UPDATE', layoutPending: false,
  diagramExportBusy: false, cameraGeneration: 0,
  beginLayout: interactionOrigin => set({ interactionOrigin, layoutPending: true, layoutDiagnostics: undefined }), setInteractionOrigin: interactionOrigin => set({ interactionOrigin }),
  setStarted: started => set({ started }), setJsonInput: jsonInput => set({ jsonInput }), setProjectName: projectName => set({ projectName }), setDialect: dialect => set({ dialect }), setDiagram: update => set(state => {
    const a=state.diagram,b={...a,...update}
    if(a.layoutDirection===b.layoutDirection&&a.nodeSpacing===b.nodeSpacing&&a.edgeClearance===b.edgeClearance&&a.relationshipLabels===b.relationshipLabels&&a.grid===b.grid&&a.viewport?.x===b.viewport?.x&&a.viewport?.y===b.viewport?.y&&a.viewport?.zoom===b.viewport?.zoom)return state
    return {diagram:b}
  }), setActiveTab: activeTab => set({ activeTab }), setFocusMode: focusMode => set({ focusMode }),
  selectTable: selectedTableId => set({ selectedTableId, selectedRelationshipId: undefined }), selectRelationship: selectedRelationshipId => set({ selectedRelationshipId, selectedTableId: undefined }),
  // Canonical editing operations are immutable. History can share unchanged tables/columns safely.
  replaceSchema: (schema, history = true, interactionOrigin = 'PROGRAMMATIC_UPDATE') => set(state => ({ schema, interactionOrigin, layoutPending: false, layoutDiagnostics: undefined, selectedTableId: schema.tables.some(table => table.id === state.selectedTableId) ? state.selectedTableId : undefined, selectedRelationshipId: schema.relationships.some(relationship => relationship.id === state.selectedRelationshipId) ? state.selectedRelationshipId : undefined, past: history ? [...state.past.slice(-39), state.schema] : state.past, future: history ? [] : state.future })),
  generate: (rootName = 'records') => { try { const input = get().jsonInput; if (input.length > MAX_JSON_INPUT_CHARS) throw new Error('JSON input exceeds the 5 MB practical browser limit. Split the document or reduce the sample before inference.'); const parsed: unknown = JSON.parse(input); const schema = inferSchema(parsed, rootName); set(state => ({ cameraGeneration: state.cameraGeneration + 1, schema, interactionOrigin: 'INITIAL_GENERATION', layoutPending: true, layoutDiagnostics: undefined, selectedTableId: schema.tables[0]?.id, selectedRelationshipId: undefined, diagram: { ...state.diagram, viewport: undefined }, past: [...state.past.slice(-39), cloneSchema(state.schema)], future: [], notice: { kind: schema.warnings.length ? 'info' : 'success', message: `Generated ${schema.tables.length} tables and ${schema.relationships.length} relationships${schema.warnings.length ? ` with ${schema.warnings.length} inference warning${schema.warnings.length === 1 ? '' : 's'}` : ''}.` } })); arrangeNewSchema(schema) } catch (error) { get().notify('error', error instanceof Error ? error.message : 'Invalid JSON input.') } },
  loadExample: id => { const item = examples.find(e => e.id === id); if (!item) return; const jsonInput = JSON.stringify(item.data, null, 2); const parsed = item.data; const schema = inferSchema(parsed, item.id); set(state => ({ cameraGeneration: state.cameraGeneration + 1, jsonInput, schema, interactionOrigin: 'INITIAL_GENERATION', layoutPending: true, layoutDiagnostics: undefined, diagram: { ...state.diagram, viewport: undefined }, projectName: item.name, started: true, selectedTableId: schema.tables[0]?.id, selectedRelationshipId: undefined, activeTab: 'design', past: [...state.past.slice(-39), cloneSchema(state.schema)], future: [], notice: { kind: 'success', message: `${item.name} loaded.` } })); arrangeNewSchema(schema) },
  newProject: () => set(state => ({ cameraGeneration: state.cameraGeneration + 1, projectId: crypto.randomUUID(), projectName: 'Untitled project', jsonInput: '{\n  \n}', schema: createEmptySchema(), interactionOrigin: 'PROGRAMMATIC_UPDATE', layoutPending: false, layoutDiagnostics: undefined, snapshots: [], diagram: { ...state.diagram, viewport: undefined }, selectedTableId: undefined, selectedRelationshipId: undefined, activeTab: 'design', started: true, past: [], future: [] })),
  loadProject: project => { const schema = cloneSchema(project.schema); set({ cameraGeneration: get().cameraGeneration + 1, projectId: project.id, projectName: project.name, jsonInput: project.jsonInput, schema, interactionOrigin: 'PROJECT_RESTORE', layoutPending: true, layoutDiagnostics: undefined, snapshots: structuredClone(project.snapshots), dialect: project.dialect, diagram: { ...defaultDiagramSettings(), ...project.diagram }, selectedTableId: project.schema.tables[0]?.id, selectedRelationshipId: undefined, activeTab: 'design', started: true, past: [], future: [], notice: { kind: 'success', message: `Opened “${project.name}”.` } }); arrangeNewSchema(schema, 'PROJECT_RESTORE') },
  snapshot: name => set(state => ({ snapshots: [...state.snapshots.slice(-99), { id: crypto.randomUUID(), name: name ?? `Version ${state.snapshots.length + 1}`, createdAt: new Date().toISOString(), schema: cloneSchema(state.schema) }], notice: { kind: 'success', message: 'Schema version saved for comparison.' } })),
  addSnapshot: snapshot => set(state => ({ snapshots: [...state.snapshots.slice(-99), structuredClone(snapshot)], notice: { kind: 'success', message: `Imported “${snapshot.name}” as a comparison baseline.` } })),
  undo: () => set(state => { const previous = state.past.at(-1); if (!previous) return state; return { schema: previous, interactionOrigin: 'PROGRAMMATIC_UPDATE', layoutPending: false, layoutDiagnostics: undefined, selectedTableId: previous.tables.some(table => table.id === state.selectedTableId) ? state.selectedTableId : undefined, selectedRelationshipId: previous.relationships.some(relationship => relationship.id === state.selectedRelationshipId) ? state.selectedRelationshipId : undefined, past: state.past.slice(0, -1), future: [state.schema, ...state.future] } }),
  redo: () => set(state => { const next = state.future[0]; if (!next) return state; return { schema: next, interactionOrigin: 'PROGRAMMATIC_UPDATE', layoutPending: false, layoutDiagnostics: undefined, selectedTableId: next.tables.some(table => table.id === state.selectedTableId) ? state.selectedTableId : undefined, selectedRelationshipId: next.relationships.some(relationship => relationship.id === state.selectedRelationshipId) ? state.selectedRelationshipId : undefined, past: [...state.past, state.schema], future: state.future.slice(1) } }),
  notify: (kind, message) => set({ notice: { kind, message } }), clearNotice: () => set({ notice: undefined }),
  toProject: (working = false) => { const state = get(); return { format: 'schemagrid-project', formatVersion: 1, id: working ? 'working' : state.projectId, name: state.projectName, jsonInput: state.jsonInput, schema: cloneSchema(state.schema), snapshots: structuredClone(state.snapshots), dialect: state.dialect, diagram: structuredClone(state.diagram), updatedAt: new Date().toISOString() } },
}))
