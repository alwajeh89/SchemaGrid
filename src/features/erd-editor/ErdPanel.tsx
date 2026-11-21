import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Connection,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  Handle,
  Node,
  NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStoreApi,
  useViewport,
  type Viewport,
  useUpdateNodeInternals,
} from '@xyflow/react'
import {
  Check,
  ChevronDown,
  Columns3,
  Eye,
  EyeOff,
  Focus,
  ScanSearch,
  Grid3X3,
  ImageDown,
  Info,
  KeyRound,
  LayoutDashboard,
  Link2,
  Maximize2,
  Minimize2,
  Network,
  Plus,
  RotateCcw,
  Rows3,
  Settings2,
  Table2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, IconButton } from '../../components/ui'
import { DatabaseSchema, Table } from '../../models/schema'
import { useAppStore } from '../../stores/useAppStore'
import { addRelationship, addTable, updatePosition } from '../schema-inspector/operations'
import { DiagramExportFormat, ExportPhase, OversizedPngError, PngPlan, exportFullDiagram } from './exportDiagram'
import { usePreferences } from '../../stores/usePreferences'
import { THEMES } from '../../lib/themes'
import { prepareRelationshipVisuals, type RelationshipVisual } from './diagramVisuals'
import { RelationshipTooltip } from './RelationshipTooltip'
import { TABLE_NODE_WIDTH, tableNodeHeight } from './layout'
import { RoutePoint, RouteSide, prepareSchemaRouting } from './routing'
import { NodePort, prepareNodePorts } from './nodePorts'
import { GeometryDiagnostics, MeasuredDimensions, affectedDragConflicts, collisionIds, finalizeManualMove, hasHardConflicts, inspectGeometry, layoutAndRepair, makeRoomForCrowdedFields, previewDragRouting, repairGeometry } from './geometry'
import { centeredViewport, diagramBounds } from './viewportFraming'
import { SmartSearch } from '../erd-search/SmartSearch'
import { InitialViewport } from './InitialViewport'
import { TableEntrance } from './TableEntrance'

type TableNodeData = {
  table: Table
  selected: boolean
  related: boolean
  dimmed: boolean
  compact: boolean
  foreignKeyColumnIds: string[]
  vertical: boolean
  ports: NodePort[]
  highlightedColumnIds: string[]
  colliding: boolean
}
type TableFlowNode = Node<TableNodeData, 'table'>
type RelationshipEdgeData = { visual?: RelationshipVisual; selected: boolean; hovered: boolean; dimmed: boolean; showLabel: boolean }
type RelationshipFlowEdge = Edge<RelationshipEdgeData, 'relationship'>

const sidePosition: Record<RouteSide, Position> = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom }
// Absolute handles are relative to the node's padding box, one pixel inside its border.
const relationshipPorts = (ports:NodePort[]) => ports.map(port=><Handle key={port.id} id={port.id} type={port.endpoint} position={sidePosition[port.side]} className={`column-handle relationship-port ${port.side==='left'||port.side==='right'?'':'vertical-port'}`} style={port.side==='left'||port.side==='right'?{top:port.y-1,...(port.side==='left'?{left:-1}:{right:-1})}:{left:port.x-1}}/>)

const TableNode = memo(({ id, data }: NodeProps<TableFlowNode>) => {
  const updateInternals = useUpdateNodeInternals()
  useEffect(() => { const frame = requestAnimationFrame(() => updateInternals(id)); return () => cancelAnimationFrame(frame) }, [id, data.ports, data.table.columns, updateInternals])
  return <div data-table-id={data.table.id} className={`table-node ${data.selected ? 'selected' : ''} ${data.related ? 'related' : ''} ${data.dimmed ? 'dimmed' : ''} ${data.compact ? 'compact' : ''} ${data.colliding ? 'collision' : ''}`}>
  <div className="table-node-head"><span className="table-glyph"><Table2 size={15} aria-hidden="true"/></span><strong aria-label={data.table.name}>{data.table.name}</strong><span>{data.table.columns.length} {data.table.columns.length === 1 ? 'field' : 'fields'}</span></div>
  <div className="table-cols">{data.table.columns.map(column => { const foreignKey = data.foreignKeyColumnIds.includes(column.id); return <div data-column-id={column.id} className={`table-col ${data.highlightedColumnIds.includes(column.id) ? 'connection-highlight' : ''}`} key={column.id}>
    <Handle id={`${column.id}:target-left`} type="target" position={Position.Left} className="column-handle connection-port" aria-hidden="true"/>
    <span className={`key-slot ${column.primaryKey ? 'primary' : foreignKey ? 'foreign' : ''}`} role={column.primaryKey || foreignKey ? 'img' : undefined} aria-label={column.primaryKey ? 'Primary key' : foreignKey ? 'Foreign key' : undefined}>{column.primaryKey ? <KeyRound size={11}/> : foreignKey ? <Link2 size={11}/> : null}</span>
    <span className="col-name" aria-label={column.name}>{column.name}</span><code>{column.dataType}</code><span className="nullability">{column.nullable ? 'NULL' : 'NOT NULL'}</span>
    <Handle id={`${column.id}:source-right`} type="source" position={Position.Right} className="column-handle connection-port" aria-hidden="true"/>
  </div>})}</div>
  <div className="table-entrance-layer" aria-hidden="true"/>
  {relationshipPorts(data.ports)}
</div> },(before,after)=>{
  const a=before.data,b=after.data
  return a.table.columns===b.table.columns&&a.table.name===b.table.name&&a.ports===b.ports&&a.selected===b.selected&&a.related===b.related&&a.dimmed===b.dimmed&&a.compact===b.compact&&a.vertical===b.vertical&&a.colliding===b.colliding&&a.highlightedColumnIds.join(':')===b.highlightedColumnIds.join(':')&&a.foreignKeyColumnIds===b.foreignKeyColumnIds
})
TableNode.displayName = 'TableNode'

const RelationshipEdge = memo((props: EdgeProps<RelationshipFlowEdge>) => {
  const data = props.data, visual = data?.visual
  if (!data || !visual || !visual.path) return null
  const classes = `${data.selected ? 'selected' : ''} ${data.hovered ? 'hovered' : ''} ${data.dimmed ? 'dimmed' : ''}`
  return <>
    <BaseEdge id={props.id} path={visual.path} interactionWidth={18} className={`relationship-path ${classes}`}/>
    <path className={`cardinality-mark ${classes}`} d={visual.markerPath}/>
    {data.showLabel && visual.label && <EdgeLabelRenderer><div data-relationship-id={props.id} className={`relationship-label ${classes}`} style={{ transform: `translate(-50%, -50%) translate(${visual.label.x}px,${visual.label.y}px)` }}>{visual.notation.label}</div></EdgeLabelRenderer>}
  </>
})
RelationshipEdge.displayName = 'RelationshipEdge'

const nodeTypes = { table: TableNode }
const edgeTypes = { relationship: RelationshipEdge }
/** Level of detail: far out, secondary column metadata yields to table names. CSS only, so
 * row geometry, field anchors and editing are unaffected. */
function ZoomDetail() {
  const { zoom } = useViewport(), far = zoom < .45
  useEffect(() => { const wrap = document.querySelector('#erd-export .flow-wrap'); wrap?.classList.toggle('lod-far', far); return () => wrap?.classList.remove('lod-far') }, [far])
  return null
}

const animationDuration = (milliseconds: number) => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : milliseconds
const columnIdFromHandle = (table: Table | undefined, id: string, endpoint: 'source' | 'target') => table?.columns.find(column => id === `${column.id}:${endpoint}-${endpoint === 'source' ? 'right' : 'left'}`)?.id

function DiagramTools({ schema, routing, displaySchema = schema, displayRouting = routing, focusedTableId, setFocusedTableId, diagnostics, onAddTable, focusMode, onToggleFocusMode }: { schema: DatabaseSchema; routing: ReturnType<typeof prepareSchemaRouting>; displaySchema?:DatabaseSchema; displayRouting?:ReturnType<typeof prepareSchemaRouting>; focusedTableId?: string; setFocusedTableId(id?: string): void; diagnostics: GeometryDiagnostics; onAddTable(): void; focusMode?: boolean; onToggleFocusMode?(): void }) {
  const flow = useReactFlow<TableFlowNode, RelationshipFlowEdge>()
  const flowStore = useStoreApi<TableFlowNode, RelationshipFlowEdge>()
  const viewport = useViewport()
  const diagram = useAppStore(state => state.diagram)
  const projectName = useAppStore(state => state.projectName)
  const selectedTableId = useAppStore(state => state.selectedTableId)
  const selectedRelationshipId = useAppStore(state => state.selectedRelationshipId)
  const replace = useAppStore(state => state.replaceSchema)
  const setDiagram = useAppStore(state => state.setDiagram)
  const selectTable = useAppStore(state => state.selectTable)
  const notify = useAppStore(state => state.notify)
  const beginLayout = useAppStore(state => state.beginLayout)
  const layoutPending = useAppStore(state => state.layoutPending)
  const [layoutBusy, setLayoutBusy] = useState(false)
  const exportBusy=useAppStore(state=>state.diagramExportBusy)
  const exportController=useRef<AbortController>()
  const [exportFeedback,setExportFeedback]=useState<{message:string;phase?:ExportPhase;offer?:PngPlan}>()
  useEffect(()=>()=>exportController.current?.abort(),[])
  useEffect(()=>setExportFeedback(previous=>previous?.phase?previous:undefined),[schema])
  // Camera framing from the diagram itself: current table positions with their measured sizes, plus
  // every route point, centered in React Flow's own measured canvas (which already excludes the
  // toolbar, status bar and side panels). Only the viewport changes; tables and routes never move.
  const frame = useCallback((tables: Table[], routes: Iterable<{ points: RoutePoint[] }>, limits?: { minZoom?: number; maxZoom?: number }) => {
    const { width, height } = flowStore.getState()
    const rects = tables.map(table => { const measured = flow.getInternalNode(table.id)?.measured; return { x: table.position.x, y: table.position.y, width: measured?.width ?? TABLE_NODE_WIDTH, height: measured?.height ?? tableNodeHeight(table.columns.length) } })
    return flow.setViewport(centeredViewport(diagramBounds(rects, routes), { width, height }, limits), { duration: animationDuration(240) })
  }, [flow, flowStore])
  const resetView = useCallback(() => frame(displaySchema.tables, displayRouting.routes.values()), [frame, displaySchema.tables, displayRouting])
  const focusTable = (id: string) => { const node = flow.getNode(id); if (!node) return; selectTable(id); setFocusedTableId(id); void flow.setCenter(node.position.x + TABLE_NODE_WIDTH / 2, node.position.y + tableNodeHeight(node.data.table.columns.length) / 2, {zoom:.95,duration:animationDuration(240)}) }
  // Navigation on a large diagram: frame the selected relationship's two tables, or the
  // focused/selected table with every table it is related to (its relationships stay highlighted).
  const fitNeighborhood = useCallback(() => {
    const relationship = schema.relationships.find(edge => edge.id === selectedRelationshipId), center = focusedTableId ?? selectedTableId
    const edges = relationship ? [relationship] : center ? schema.relationships.filter(edge => edge.sourceTableId === center || edge.targetTableId === center) : []
    const ids = new Set(relationship ? [relationship.sourceTableId, relationship.targetTableId] : center ? [center, ...edges.flatMap(edge => [edge.sourceTableId, edge.targetTableId])] : [])
    const pane = document.querySelector('#erd-export .flow-wrap')?.getBoundingClientRect()
    if (!ids.size || !pane) return
    if (!relationship && center) setFocusedTableId(center)
    // Frame the tables and every point of their routes: a route may pass around other tables.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    const include = (x: number, y: number) => { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y) }
    for (const table of displaySchema.tables) if (ids.has(table.id)) { include(table.position.x, table.position.y); include(table.position.x + TABLE_NODE_WIDTH, table.position.y + tableNodeHeight(table.columns.length)) }
    for (const edge of edges) for (const point of displayRouting.routes.get(edge.id)?.points ?? []) include(point.x, point.y)
    const margin = 48, zoom = Math.max(.12, Math.min(1.05, pane.width / (right - left + margin * 2), pane.height / (bottom - top + margin * 2)))
    void flow.setCenter((left + right) / 2, (top + bottom) / 2, { zoom, duration: animationDuration(260) })
  }, [displayRouting, displaySchema.tables, flow, focusedTableId, schema.relationships, selectedRelationshipId, selectedTableId, setFocusedTableId])
  const runLayout = useCallback(async (direction=diagram.layoutDirection) => {
    setLayoutBusy(true); beginLayout('AUTO_LAYOUT')
    try {
      const result = await layoutAndRepair(schema, { direction, spacing: diagram.nodeSpacing, clearance: diagram.edgeClearance }, 'AUTO_LAYOUT')
      if(useAppStore.getState().schema !== schema) return
      replace(result.schema, true, 'AUTO_LAYOUT'); useAppStore.setState({ layoutDiagnostics: result.diagnostics })
      setFocusedTableId(undefined)
      // Frame the laid-out result directly (not React Flow's possibly stale node lookup), at a
      // readable working zoom; Reset View gives the full overview.
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      await frame(result.schema.tables, result.routing.routes.values(), { minZoom: .85, maxZoom: 1.05 })
      if (hasHardConflicts(result.diagnostics)) notify('info', 'Layout updated. Remaining geometry issues are recorded in Routing diagnostics.')
      else notify('success', `${direction === 'horizontal' ? 'Horizontal' : direction === 'vertical' ? 'Vertical' : 'Balanced'} layout applied.`)
    } catch { notify('error', 'Automatic layout could not be completed.'); if(useAppStore.getState().schema === schema) useAppStore.setState({layoutPending:false}) }
    finally { setLayoutBusy(false) }
  },[beginLayout,diagram.layoutDirection,diagram.nodeSpacing,diagram.edgeClearance,frame,notify,replace,schema,setFocusedTableId])
  useEffect(()=>{const listener=(event:Event)=>{const action=(event as CustomEvent<string>).detail;if(action==='reset')void resetView();else if((action==='layout'||action==='balanced')&&!layoutPending&&!layoutBusy){if(action==='balanced')setDiagram({layoutDirection:'balanced'});void runLayout(action==='balanced'?'balanced':diagram.layoutDirection)}};window.addEventListener('schemagrid:diagram-command',listener);return()=>window.removeEventListener('schemagrid:diagram-command',listener)},[resetView,layoutPending,layoutBusy,runLayout,setDiagram,diagram.layoutDirection])
  const exportDiagram = useCallback(async (format: DiagramExportFormat, scale?:number) => {
    if(exportController.current||useAppStore.getState().diagramExportBusy) return
    if(layoutPending) {notify('info','Wait for automatic layout to finish before exporting.');return}
    const controller=new AbortController();exportController.current=controller;useAppStore.setState({diagramExportBusy:true})
    try {
      const result=await exportFullDiagram({schema:displaySchema,routing:displayRouting,dark:document.documentElement.classList.contains('dark'),theme:usePreferences.getState().theme,relationshipLabels:diagram.relationshipLabels},format,projectName,{scale,signal:controller.signal,onProgress:phase=>setExportFeedback({phase,message:`${phase[0].toUpperCase()+phase.slice(1)} ${format.toUpperCase()}…`})})
      setExportFeedback(undefined);notify('success',`Full ERD exported as ${format.toUpperCase()}${format==='png'?` · ${result.scale}× · ${result.width} × ${result.height}`:''}.`)
    } catch(error) {
      if(error instanceof DOMException&&error.name==='AbortError') setExportFeedback(undefined)
      else if(error instanceof OversizedPngError) setExportFeedback({message:error.message,offer:error.alternative})
      else {const message=error instanceof Error?error.message:'The diagram could not be exported.';setExportFeedback({message});notify('error',message)}
    } finally {exportController.current=undefined;useAppStore.setState({diagramExportBusy:false})}
  },[displaySchema,displayRouting,diagram.relationshipLabels,layoutPending,notify,projectName])
  useEffect(() => { const listener = (event: Event) => void exportDiagram((event as CustomEvent<DiagramExportFormat>).detail); window.addEventListener('schemagrid:export-diagram', listener); return () => window.removeEventListener('schemagrid:export-diagram', listener) }, [exportDiagram])
  // Toolbar menus behave like menus: one open at a time, closed by an outside click or Escape.
  const toolbarRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = toolbarRef.current; if (!root) return
    const menus = () => [...root.querySelectorAll<HTMLDetailsElement>(':scope > details[open]')]
    const pointer = (event: PointerEvent) => { for (const menu of menus()) if (!menu.contains(event.target as globalThis.Node)) menu.open = false }
    const toggle = (event: Event) => { const target = event.target as HTMLDetailsElement; if (target.parentElement !== root || !target.open) return; for (const menu of menus()) if (menu !== target) menu.open = false }
    const key = (event: KeyboardEvent) => { if (event.key !== 'Escape') return; const open = menus(); if (!open.length) return; event.stopPropagation(); open.forEach(menu => { menu.open = false }); open[0].querySelector('summary')?.focus() }
    window.addEventListener('pointerdown', pointer, true); root.addEventListener('toggle', toggle, true); root.addEventListener('keydown', key)
    return () => { window.removeEventListener('pointerdown', pointer, true); root.removeEventListener('toggle', toggle, true); root.removeEventListener('keydown', key) }
  }, [])
  return <>
    <div ref={toolbarRef} className="diagram-toolbar" aria-label="Diagram toolbar">
      <span className="diagram-toolbar-title"><Network size={15} aria-hidden="true"/> Diagram</span>
      <SmartSearch schema={schema} onFocusTable={setFocusedTableId}/>
      <Button className="auto-layout-button" aria-label="Auto layout" disabled={layoutBusy || layoutPending} onClick={() => void runLayout()}><LayoutDashboard size={15}/><span>{layoutBusy || layoutPending ? 'Arranging…' : 'Auto layout'}</span></Button>
      <details className="diagram-layout"><summary aria-label="Layout options" title="Layout direction & spacing"><ChevronDown size={14}/></summary><div><span className="menu-label">DIRECTION</span>{([['balanced','Balanced',Network],['horizontal','Horizontal',Columns3],['vertical','Vertical',Rows3]] as const).map(([direction,label,Icon]) => <button key={direction} aria-label={`Use ${direction} layout`} aria-pressed={diagram.layoutDirection === direction} onClick={() => setDiagram({ layoutDirection: direction })}><Icon size={15}/> {label}{diagram.layoutDirection === direction && <Check size={14} className="menu-check"/>}</button>)}<span className="menu-label">SPACING</span><label>Table spacing<select aria-label="Table spacing" value={diagram.nodeSpacing} onChange={event => setDiagram({nodeSpacing:Number(event.target.value)})}><option value={48}>Compact</option><option value={72}>Comfortable</option><option value={88}>Balanced</option><option value={112}>Airy</option><option value={128}>Spacious</option></select></label><label>Node clearance<select aria-label="Edge clearance" value={diagram.edgeClearance} onChange={event => setDiagram({edgeClearance:Number(event.target.value)})}>{[16,22,24,28,40,56].map(value => <option key={value} value={value}>{value} px</option>)}</select></label><p className="menu-hint">Applied by Auto layout.</p></div></details>
      <span className="toolbar-spacer" aria-hidden="true"/><IconButton label="Add table" onClick={onAddTable}><Plus size={15}/></IconButton>
      <details className="diagram-options"><summary aria-label="Diagram display settings" title="Display & diagnostics"><Settings2 size={16}/>{hasHardConflicts(diagnostics) && <span className="menu-alert" aria-hidden="true"/>}</summary><div><span className="menu-label">DISPLAY</span><button onClick={() => setDiagram({ relationshipLabels: !diagram.relationshipLabels })} aria-label={diagram.relationshipLabels ? 'Hide relationship labels' : 'Show relationship labels'}>{diagram.relationshipLabels ? <Eye size={15}/> : <EyeOff size={15}/>} Relationship labels <span>{diagram.relationshipLabels ? 'On' : 'Off'}</span></button><button aria-label={diagram.grid ? 'Hide grid' : 'Show grid'} onClick={() => setDiagram({grid:!diagram.grid})}><Grid3X3 size={15}/> Canvas grid <span>{diagram.grid ? 'On' : 'Off'}</span></button><span className="menu-label">RELATIONSHIPS</span><p className="menu-hint">{schema.relationships.length} relationship{schema.relationships.length === 1 ? '' : 's'}, each drawn individually.{diagnostics.constrainedEndpointIds.length > 0 && <> {diagnostics.constrainedEndpointIds.length} sit at a crowded field row; Auto layout adds room.</>}</p><details className="diagram-diagnostics"><summary aria-label="Routing diagnostics" title="Routing diagnostics"><Info size={15}/> Routing diagnostics <span>{hasHardConflicts(diagnostics) ? 'Issues' : 'Clean'}</span></summary><div><dl><dt>Action</dt><dd>{diagnostics.origin.toLowerCase().replaceAll('_',' ')}</dd><dt>Table overlaps</dt><dd>{diagnostics.overlappingTableIds.length}</dd><dt>Blocked connections</dt><dd>{diagnostics.blockedRelationshipIds.length}</dd><dt>Table intersections</dt><dd>{diagnostics.intersectingRelationshipIds.length}</dd><dt>Clearance issues</dt><dd>{diagnostics.insufficientClearanceIds.length}</dd><dt>Parallel overlaps</dt><dd>{diagnostics.parallelOverlaps}</dd><dt>Crowded endpoints</dt><dd>{diagnostics.constrainedEndpointIds.length}</dd><dt>Repair passes</dt><dd>{diagnostics.passes}</dd></dl>{diagnostics.budgetExhausted && <p>The local repair limit was reached. The safest result was retained.</p>}{diagnostics.blockedRelationshipIds.length > 0 && <p>Some routes remain blocked. Auto layout can reposition tables to create more space.</p>}</div></details></div></details>
      <details className="diagram-export"><summary title="Export diagram" aria-label="Export diagram"><ImageDown size={15}/><span>Export</span></summary><div><button disabled={exportBusy||layoutPending} onClick={() => void exportDiagram('png')}>PNG · full diagram · 2×</button><button disabled={exportBusy||layoutPending} onClick={() => void exportDiagram('svg')}>SVG · full diagram</button></div></details>
    </div>
    <div className="canvas-navigation" aria-label="Canvas navigation"><span className="diagram-count">
      <span><Table2 size={12} aria-hidden="true"/>{schema.tables.length}<span className="diagram-count-unit"> {schema.tables.length === 1 ? 'table' : 'tables'}</span></span>
      <i aria-hidden="true"/>
      <span><Network size={12} aria-hidden="true"/>{schema.relationships.length}<span className="diagram-count-unit"> {schema.relationships.length === 1 ? 'relationship' : 'relationships'}</span></span>
    </span><span className="toolbar-spacer" aria-hidden="true"/><IconButton label={focusedTableId ? 'Clear table focus' : 'Focus selected table'} aria-pressed={Boolean(focusedTableId)} disabled={!selectedTableId && !focusedTableId} onClick={() => focusedTableId ? setFocusedTableId(undefined) : selectedTableId && focusTable(selectedTableId)}><Focus size={15}/></IconButton><IconButton label={selectedRelationshipId ? 'Fit selected relationship' : 'Fit table neighborhood'} disabled={!selectedRelationshipId && !selectedTableId && !focusedTableId} onClick={fitNeighborhood}><ScanSearch size={15}/></IconButton><span className="tool-divider" aria-hidden="true"/><IconButton label="Zoom out" onClick={() => flow.zoomOut({duration:animationDuration(180)})}><ZoomOut size={15}/></IconButton><span className="zoom-level">{Math.round(viewport.zoom*100)}%</span><IconButton label="Zoom in" onClick={() => flow.zoomIn({duration:animationDuration(180)})}><ZoomIn size={15}/></IconButton><span className="tool-divider" aria-hidden="true"/><Button className="reset-view-button" aria-label="Reset view" title="Center the whole diagram in view" onClick={() => void resetView()}><RotateCcw size={14}/><span>Reset view</span></Button>{onToggleFocusMode && <IconButton label={focusMode ? 'Exit focus mode' : 'Enter focus mode'} aria-pressed={Boolean(focusMode)} onClick={onToggleFocusMode}>{focusMode ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}</IconButton>}</div>
    {exportFeedback&&<div className={`diagram-export-status ${exportBusy?'busy':''}`} role="status" aria-label="Diagram export status"><span>{exportBusy&&<span className="loader"/>}{exportFeedback.message}</span><div>{exportBusy?<Button onClick={()=>exportController.current?.abort()}>Cancel export</Button>:<>{exportFeedback.offer?.safe&&<Button onClick={()=>void exportDiagram('png',exportFeedback.offer!.scale)}>Export lower-resolution PNG · {exportFeedback.offer.scale}× · {exportFeedback.offer.width} × {exportFeedback.offer.height}</Button>}{exportFeedback.offer&&<Button onClick={()=>void exportDiagram('svg')}>Export vector SVG</Button>}<Button variant="ghost" onClick={()=>setExportFeedback(undefined)}>Dismiss export message</Button></>}</div></div>}
  </>
}

export function ErdPanel() {
  const theme=usePreferences(state=>state.theme)
  const focusMode = useAppStore(state => state.focusMode)
  const setFocusMode = useAppStore(state => state.setFocusMode)
  const schema = useAppStore(state => state.schema)
  const projectId = useAppStore(state => state.projectId)
  const generation = useAppStore(state => state.cameraGeneration)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [framedGeneration, setFramedGeneration] = useState<number>()
  const cameraReady = generation === framedGeneration
  const revealDiagram = useCallback((viewport: Viewport) => {
    const state = useAppStore.getState()
    if (state.cameraGeneration !== generation) return
    state.setDiagram({ viewport })
    setFramedGeneration(generation)
  }, [generation])
  const selectedTableId = useAppStore(state => state.selectedTableId)
  const selectedRelationshipId = useAppStore(state => state.selectedRelationshipId)
  const diagram = useAppStore(state => state.diagram)
  const replace = useAppStore(state => state.replaceSchema)
  const setDiagram = useAppStore(state => state.setDiagram)
  const selectTable = useAppStore(state => state.selectTable)
  const selectRelationship = useAppStore(state => state.selectRelationship)
  const notify = useAppStore(state => state.notify)
  const interactionOrigin = useAppStore(state => state.interactionOrigin)
  const layoutPending = useAppStore(state => state.layoutPending)
  const layoutDiagnostics = useAppStore(state => state.layoutDiagnostics)
  const [focusedTableId, setFocusedTableId] = useState<string>()
  const [hoveredRelationship, setHoveredRelationship] = useState<{ id: string; anchor: RoutePoint }>()
  const inspectionPointer = useRef<RoutePoint>()
  const focusedEdgeId = useRef<string>()
  const edgeFocusFrame = useRef<number>()
  const edgePreviewDismissed = useRef(false)
  const maintainEdgeFocus = (id: string, attempts = 2) => {
    if (edgeFocusFrame.current !== undefined) cancelAnimationFrame(edgeFocusFrame.current)
    edgeFocusFrame.current = requestAnimationFrame(() => {
      edgeFocusFrame.current = undefined
      // Controlled node/handle updates can briefly replace a focused SVG group.
      // Never steal focus from a dialog, editor, toolbar, or another browser window.
      if (focusedEdgeId.current !== id || !document.hasFocus() || (document.activeElement !== document.body && document.activeElement !== document.documentElement)) return
      const edge = [...document.querySelectorAll<HTMLElement>('#erd-export .react-flow__edge')].find(element => element.dataset.id === id)
      if (edge) edge.focus({ preventScroll: true })
      else if (attempts) maintainEdgeFocus(id, attempts - 1)
    })
  }
  useEffect(() => {
    const pointer = (event: PointerEvent) => { if (!(event.target as Element).closest('.react-flow__edge')) focusedEdgeId.current = undefined }
    window.addEventListener('pointerdown', pointer, true)
    return () => { window.removeEventListener('pointerdown', pointer, true); if (edgeFocusFrame.current !== undefined) cancelAnimationFrame(edgeFocusFrame.current) }
  }, [])
  const [dragPosition, setDragPosition] = useState<{ id: string; position: RoutePoint }>()
  const [dragWarning, setDragWarning] = useState<{ tableId: string; original: RoutePoint; committedSchema: DatabaseSchema; conflicts: string[] }>()
  const dragRef = useRef<{ id: string; original: RoutePoint; before: GeometryDiagnostics; dimensions: MeasuredDimensions }>()
  const dragFrame = useRef<number>()
  const pendingPosition = useRef<{ id: string; position: RoutePoint }>()
  const options = useMemo(() => ({ direction: diagram.layoutDirection, spacing: diagram.nodeSpacing, clearance: diagram.edgeClearance }), [diagram.layoutDirection, diagram.nodeSpacing, diagram.edgeClearance])
  useEffect(() => () => { if(dragFrame.current !== undefined) cancelAnimationFrame(dragFrame.current) }, [])
  useEffect(() => {
    setFocusedTableId(undefined)
    setHoveredRelationship(undefined)
  }, [generation])
  useEffect(() => {
    if (interactionOrigin !== 'INITIAL_GENERATION' && interactionOrigin !== 'AUTO_LAYOUT' && interactionOrigin !== 'PROJECT_RESTORE') return
    setDragWarning(undefined)
    setDragPosition(undefined)
    dragRef.current = undefined
  }, [interactionOrigin, generation])
  const visualTables = useMemo(() => dragPosition ? schema.tables.map(table => table.id === dragPosition.id ? { ...table, position: dragPosition.position } : table) : schema.tables, [schema.tables, dragPosition])
  const visualSchema = useMemo(() => visualTables === schema.tables ? schema : { ...schema, tables: visualTables }, [schema, visualTables])
  const selectedRelationship = useMemo(() => schema.relationships.find(relationship => relationship.id === selectedRelationshipId), [schema.relationships, selectedRelationshipId])
  const hoveredEdge = useMemo(() => schema.relationships.find(relationship => relationship.id === hoveredRelationship?.id), [schema.relationships, hoveredRelationship?.id])
  const tracedRelationship = hoveredEdge ?? selectedRelationship
  const highlightedColumns = useMemo(() => {
    const result = new Map<string, string[]>()
    for (const edge of [selectedRelationship, hoveredEdge]) if (edge) {
      result.set(edge.sourceTableId, [...(result.get(edge.sourceTableId) ?? []), edge.sourceColumnId])
      result.set(edge.targetTableId, [...(result.get(edge.targetTableId) ?? []), edge.targetColumnId])
    }
    return result
  }, [selectedRelationship, hoveredEdge])
  const relatedTableIds = useMemo(() => { const ids = new Set<string>(); if (!focusedTableId) return ids; ids.add(focusedTableId); schema.relationships.forEach(relationship => { if (relationship.sourceTableId === focusedTableId) ids.add(relationship.targetTableId); if (relationship.targetTableId === focusedTableId) ids.add(relationship.sourceTableId) }); return ids }, [schema.relationships, focusedTableId])
  const foreignKeyColumnIds = useMemo(() => schema.relationships.map(relationship => relationship.sourceColumnId), [schema.relationships])
  const baselineRouting = useMemo(() => prepareSchemaRouting(schema.tables, schema.relationships, diagram.layoutDirection, diagram.edgeClearance), [schema.tables, schema.relationships, diagram.layoutDirection, diagram.edgeClearance])
  const routing = useMemo(() => dragPosition ? previewDragRouting(schema, baselineRouting, dragPosition.id, dragPosition.position, { ...options, dimensions: dragRef.current?.dimensions }) : baselineRouting, [schema, baselineRouting, dragPosition, options])
  const relationshipVisuals = useMemo(() => prepareRelationshipVisuals(visualSchema, routing), [visualSchema, routing])
  const hoveredDetails = useMemo(() => {
    if (!hoveredEdge) return undefined
    const source = schema.tables.find(table => table.id === hoveredEdge.sourceTableId), target = schema.tables.find(table => table.id === hoveredEdge.targetTableId)
    return { name: hoveredEdge.name, endpoints: `${source?.name}.${source?.columns.find(column => column.id === hoveredEdge.sourceColumnId)?.name} → ${target?.name}.${target?.columns.find(column => column.id === hoveredEdge.targetColumnId)?.name}`, description: relationshipVisuals.get(hoveredEdge.id)?.notation.description ?? '' }
  }, [hoveredEdge, schema.tables, relationshipVisuals])
  const diagnostics = useMemo(() => ({ ...inspectGeometry(schema, baselineRouting, interactionOrigin, diagram.edgeClearance), passes: layoutDiagnostics?.passes ?? 0, elapsedMs: layoutDiagnostics?.elapsedMs ?? 0, budgetExhausted: layoutDiagnostics?.budgetExhausted ?? false }), [schema, baselineRouting, interactionOrigin, diagram.edgeClearance, layoutDiagnostics])
  const collidingIds = useMemo(() => { if(!dragPosition) return new Set<string>(); const ids = collisionIds(visualTables, dragPosition.id, dragRef.current?.dimensions); return new Set(ids.length ? [dragPosition.id, ...ids] : []) }, [visualTables, dragPosition])
  useEffect(() => { if(!dragWarning) return; const remaining = new Set([...diagnostics.blockedRelationshipIds, ...diagnostics.intersectingRelationshipIds, ...diagnostics.insufficientClearanceIds]); if(!dragWarning.conflicts.some(id => remaining.has(id))) setDragWarning(undefined) }, [diagnostics, dragWarning])
  const anchors = routing.anchors
  const previousPorts=useRef(new Map<string,NodePort[]>())
  const nodePorts=useMemo(()=>{const result=prepareNodePorts(visualTables,schema.relationships,routing,previousPorts.current);previousPorts.current=result;return result},[visualTables,schema.relationships,routing])
  const nodes = useMemo<TableFlowNode[]>(() => visualTables.map(table => ({ id: table.id, type: 'table', position: table.position, width: TABLE_NODE_WIDTH, height: tableNodeHeight(table.columns.length), data: { table, selected: table.id === selectedTableId, related: Boolean((focusedTableId && relatedTableIds.has(table.id) && table.id !== focusedTableId) || highlightedColumns.has(table.id)), dimmed: Boolean(focusedTableId && !relatedTableIds.has(table.id) && !highlightedColumns.has(table.id)), compact: false, foreignKeyColumnIds, vertical: false, ports:nodePorts.get(table.id)!, highlightedColumnIds:highlightedColumns.get(table.id) ?? [], colliding: collidingIds.has(table.id) }, ariaLabel: `Table ${table.name}` })), [visualTables, nodePorts, selectedTableId, highlightedColumns, focusedTableId, relatedTableIds, foreignKeyColumnIds, collidingIds])
  const edges = useMemo<RelationshipFlowEdge[]>(() => {
    return schema.relationships.map(relationship => {
      const sides = anchors.get(relationship.id) ?? { source: 'right' as const, target: 'left' as const }, visual = relationshipVisuals.get(relationship.id)
      const selected = relationship.id === selectedRelationshipId, hovered = relationship.id === hoveredRelationship?.id
      return { id: relationship.id, type: 'relationship', source: relationship.sourceTableId, target: relationship.targetTableId, sourceHandle: `${relationship.sourceColumnId}:source-${sides.source}:${relationship.id}`, targetHandle: `${relationship.targetColumnId}:target-${sides.target}:${relationship.id}`, data: { visual, selected, hovered, dimmed: !selected && !hovered && Boolean((focusedTableId && relationship.sourceTableId !== focusedTableId && relationship.targetTableId !== focusedTableId) || tracedRelationship), showLabel: diagram.relationshipLabels }, selected, zIndex: selected || hovered ? 4 : focusedTableId && (relationship.sourceTableId === focusedTableId || relationship.targetTableId === focusedTableId) ? 2 : 1, ariaLabel: `${visual?.notation.label ?? ''} relationship ${relationship.name}. ${visual?.notation.description ?? ''}` }
    })
  }, [schema.relationships, anchors, relationshipVisuals, diagram.relationshipLabels, selectedRelationshipId, hoveredRelationship?.id, focusedTableId, tracedRelationship])
  const startDrag = (node: TableFlowNode) => {
    setHoveredRelationship(undefined)
    const dimensions: MeasuredDimensions = new Map([...document.querySelectorAll<HTMLElement>('#erd-export .react-flow__node')].map(element => [element.dataset.id!, { width: element.offsetWidth, height: element.offsetHeight }]))
    dragRef.current = { id: node.id, original: { ...schema.tables.find(table => table.id === node.id)!.position }, before: diagnostics, dimensions }
    useAppStore.getState().setInteractionOrigin('USER_NODE_DRAG'); setDragWarning(undefined)
  }
  const previewDrag = (node: TableFlowNode) => {
    pendingPosition.current = { id: node.id, position: node.position }
    if(dragFrame.current !== undefined) return
    dragFrame.current = requestAnimationFrame(() => { setDragPosition(pendingPosition.current); dragFrame.current = undefined })
  }
  const endDrag = (node: TableFlowNode) => {
    if(dragFrame.current !== undefined) cancelAnimationFrame(dragFrame.current); dragFrame.current = undefined
    const operation = dragRef.current; if(!operation || operation.id !== node.id) return
    const result = finalizeManualMove(useAppStore.getState().schema, node.id, node.position, operation.original, { ...options, dimensions: operation.dimensions })
    if(result.position.x !== operation.original.x || result.position.y !== operation.original.y) replace(result.schema, true, 'USER_NODE_DRAG')
    useAppStore.setState({layoutDiagnostics:result.diagnostics}); setDragPosition(undefined); dragRef.current = undefined
    if(affectedDragConflicts(operation.before, result.diagnostics)) setDragWarning({tableId:node.id,original:operation.original,committedSchema:result.schema,conflicts:[...result.diagnostics.blockedRelationshipIds,...result.diagnostics.intersectingRelationshipIds,...result.diagnostics.insufficientClearanceIds]})
    if(result.snapped) notify('info','Table adjusted slightly to prevent overlap.')
    else if(result.reverted) notify('info','No nearby placement was available. The original position was restored.')
  }
  // Busy fields whose relationships could not all receive their own fan slot in this arrangement.
  // Nothing is hidden; the notice offers a local repair that preserves the arrangement.
  const crowdedKey = `${projectId}:${diagnostics.constrainedEndpointIds.join('|')}`
  const [dismissedCrowding, setDismissedCrowding] = useState<string>()
  const makeRoom = () => {
    const result = makeRoomForCrowdedFields(useAppStore.getState().schema, options, 'PROGRAMMATIC_UPDATE')
    if (result.schema === useAppStore.getState().schema) { notify('info', 'No local room could be made here. Auto layout can rearrange the diagram.'); return }
    replace(result.schema, true, 'PROGRAMMATIC_UPDATE'); useAppStore.setState({ layoutDiagnostics: result.diagnostics })
    const moved = result.schema.tables.filter((table, index) => table.position !== schema.tables[index]?.position && (table.position.x !== schema.tables[index]?.position.x || table.position.y !== schema.tables[index]?.position.y)).length
    notify('success', `Room made beside crowded fields: ${moved} table${moved === 1 ? '' : 's'} shifted outward, arrangement preserved.${result.diagnostics.constrainedEndpointIds.length ? ' Some endpoints still need Auto layout.' : ''}`)
  }
  const fixMove = () => {
    if(!dragWarning) return
    const result = repairGeometry(useAppStore.getState().schema, options, 'USER_NODE_DRAG', new Set([dragWarning.tableId]))
    replace(result.schema, true, 'USER_NODE_DRAG'); useAppStore.setState({layoutDiagnostics:result.diagnostics})
    if(!hasHardConflicts(result.diagnostics)) { setDragWarning(undefined); notify('success','Connections repaired. Other table positions were preserved.') }
    else notify('info','No complete local repair was found. Undo Move or Auto layout remains available.')
  }
  const undoMove = () => {
    if(!dragWarning) return
    if(useAppStore.getState().schema === dragWarning.committedSchema) useAppStore.getState().undo()
    else replace(updatePosition(useAppStore.getState().schema,dragWarning.tableId,dragWarning.original), true, 'PROGRAMMATIC_UPDATE')
    setDragWarning(undefined)
  }
  const connect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || !connection.sourceHandle || !connection.targetHandle) return
    const sourceColumn = columnIdFromHandle(schema.tables.find(table => table.id === connection.source), connection.sourceHandle, 'source')
    const targetColumn = columnIdFromHandle(schema.tables.find(table => table.id === connection.target), connection.targetHandle, 'target')
    if (!sourceColumn || !targetColumn) { notify('error', 'The connection field no longer exists.'); return }
    try { replace(addRelationship(schema, connection.source, sourceColumn, connection.target, targetColumn), true, 'USER_RELATIONSHIP_EDIT'); notify('success', 'Relationship created.') }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Could not create relationship.') }
  }, [schema, replace, notify])
  const createTable = () => { try { const next = addTable(schema, 'new_table'); replace(next); selectTable(next.tables.at(-1)?.id) } catch (error) { notify('error', error instanceof Error ? error.message : 'Could not add table.') } }
  return <section className="panel erd-panel" id="erd-export" aria-label="Entity relationship diagram" onFocusCapture={event => {
    const edge = (event.target as Element).closest<HTMLElement>('.react-flow__edge'), id = edge?.dataset.id
    if (edge && id) {
      if (focusedEdgeId.current !== id) edgePreviewDismissed.current = false
      focusedEdgeId.current = id
      if (!edgePreviewDismissed.current) { const box = edge.getBoundingClientRect(); setHoveredRelationship(previous => previous?.id === id ? previous : { id, anchor: { x: box.x + box.width / 2, y: box.y + box.height / 2 } }) }
      maintainEdgeFocus(id)
    }
  }} onBlurCapture={event => {
    const next = event.relatedTarget as Element | null
    if (next?.closest?.('.react-flow__edge')) return
    if (!next && focusedEdgeId.current) { maintainEdgeFocus(focusedEdgeId.current); return }
    focusedEdgeId.current = undefined; setHoveredRelationship(undefined)
  }} onKeyDownCapture={event => {
    const edge = (event.target as Element).closest<HTMLElement>('.react-flow__edge'), id = edge?.dataset.id
    if (!edge || !id) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); edgePreviewDismissed.current = true; setHoveredRelationship(undefined); selectRelationship(undefined); maintainEdgeFocus(id) }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation(); edgePreviewDismissed.current = false; selectRelationship(id); maintainEdgeFocus(id)
      const box = edge.getBoundingClientRect(); setHoveredRelationship({ id, anchor: { x: box.x + box.width / 2, y: box.y + box.height / 2 } })
    }
  }}>
    <div ref={canvasRef} className="flow-wrap" data-camera={cameraReady ? 'ready' : 'preparing'} role="region" aria-label="Interactive entity relationship diagram">{schema.tables.length === 0 ? <div className="flow-empty"><div className="flow-empty-icon"><Table2 size={25} aria-hidden="true"/></div><strong>No tables yet</strong><span>Generate a schema from JSON or add a table.</span><Button onClick={createTable}><Plus size={14}/> Add table</Button></div> : <ReactFlowProvider key={generation}>
      <DiagramTools schema={schema} routing={baselineRouting} displaySchema={visualSchema} displayRouting={routing} focusedTableId={focusedTableId} setFocusedTableId={setFocusedTableId} diagnostics={diagnostics} onAddTable={createTable} focusMode={focusMode} onToggleFocusMode={() => setFocusMode(!focusMode)}/>
      <ReactFlow<TableFlowNode, RelationshipFlowEdge>
      nodes={layoutPending ? [] : nodes} edges={layoutPending ? [] : edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      style={cameraReady ? undefined : { opacity: 0, visibility: 'hidden', pointerEvents: 'none' }}
      defaultViewport={diagram.viewport} minZoom={.12} maxZoom={2.2}
      onConnect={connect} onNodeClick={(_, node) => selectTable(node.id)} onEdgeClick={(_, edge) => selectRelationship(edge.id)}
      onNodesChange={changes => { const selection = changes.find(change => change.type === 'select' && change.selected); if (selection?.type === 'select') selectTable(selection.id) }}
      onEdgesChange={changes => { const selection = changes.find(change => change.type === 'select' && change.selected); if (selection?.type === 'select') selectRelationship(selection.id); else if (changes.some(change => change.type === 'select' && !change.selected && change.id === selectedRelationshipId)) selectRelationship(undefined) }}
      onPaneClick={() => { selectTable(undefined); selectRelationship(undefined); setFocusedTableId(undefined); setHoveredRelationship(undefined) }}
      onEdgeMouseEnter={(event, edge) => { if (!inspectionPointer.current) setHoveredRelationship({ id: edge.id, anchor: { x: event.clientX, y: event.clientY } }) }}
      onEdgeMouseMove={(event, edge) => {
        const guard = inspectionPointer.current
        // Closing a popover can expose an edge without any pointer movement.
        // Resume real hover once the user deliberately moves, not on that enter.
        if (guard && Math.hypot(event.clientX-guard.x,event.clientY-guard.y)>4) { inspectionPointer.current=undefined;setHoveredRelationship({id:edge.id,anchor:{x:event.clientX,y:event.clientY}}) }
      }}
      onEdgeMouseLeave={(_, edge) => setHoveredRelationship(previous => previous?.id === edge.id ? undefined : previous)}
      onNodeDragStart={(_, node) => startDrag(node)} onNodeDrag={(_, node) => previewDrag(node)} onNodeDragStop={(_, node) => endDrag(node)}
      onMoveEnd={(_, viewport) => { if (cameraReady && useAppStore.getState().cameraGeneration === generation) setDiagram({ viewport }) }} deleteKeyCode={null}
      colorMode={THEMES[theme].dark ? 'dark' : 'light'} nodesDraggable nodesConnectable edgesReconnectable={false} elevateEdgesOnSelect={false}>
      {diagram.grid && <Background variant={BackgroundVariant.Dots} bgColor="var(--erd-background)" color="var(--erd-grid)" gap={22} size={1}/>}
      </ReactFlow>
      {!layoutPending && !cameraReady && <InitialViewport tables={schema.tables} routing={baselineRouting} restored={diagram.viewport} onReady={revealDiagram}/>}
      <ZoomDetail/>
      <TableEntrance canvas={canvasRef} generation={generation} ready={cameraReady && interactionOrigin === 'INITIAL_GENERATION'}/>
      {hoveredRelationship && hoveredDetails && !dragPosition && !layoutPending && <RelationshipTooltip {...hoveredDetails} anchor={hoveredRelationship.anchor} viewport={diagram.viewport} appearance={theme}/>}
      {(layoutPending || !cameraReady) && <div className="layout-progress" role="status"><span className="loader"/>Preparing a clear diagram…</div>}
      {!dragWarning && !layoutPending && !dragPosition && diagnostics.constrainedEndpointIds.length > 0 && dismissedCrowding !== crowdedKey && <div className="drag-warning crowding-notice" role="status" aria-label="Crowded relationships"><span>{diagnostics.constrainedEndpointIds.length} relationship{diagnostics.constrainedEndpointIds.length === 1 ? ' has' : 's have'} no free fan slot at a busy field and {diagnostics.constrainedEndpointIds.length === 1 ? 'is' : 'are'} drawn at the field row.</span><div><Button onClick={makeRoom}>Make room</Button><Button variant="ghost" onClick={() => setDismissedCrowding(crowdedKey)}>Dismiss</Button></div></div>}
      {dragWarning && !layoutPending && <div className="drag-warning" role="status" aria-label="Move conflict"><span>Some connections need more space after moving this table.</span><div><Button onClick={fixMove}>Fix Automatically</Button><Button onClick={undoMove}>Undo Move</Button><Button variant="ghost" onClick={() => setDragWarning(undefined)}>Dismiss</Button></div></div>}
    </ReactFlowProvider>}</div>
  </section>
}
