import { Archive, Braces, Check, ChevronDown, Download, FolderOpen, GitCompareArrows, Network, Palette, Pencil, Plus, Redo2, Save, Search, ShieldAlert, Sparkles, TerminalSquare, Trash2, Undo2, Upload } from 'lucide-react'
import { CSSProperties, Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react'
import { MAX_PROJECT_IMPORT_BYTES, autosaveProject, deleteProject, deserializeProject, listProjects, loadAutosave, saveProject } from './features/project-manager/persistence'
import { generateSql } from './features/sql-generator/generate'
import { examples } from './examples'
import { downloadText, slugify } from './lib/download'
import { SchemaProject } from './models/schema'
import { useAppStore } from './stores/useAppStore'
import { Brand, Welcome } from './components/Welcome'
import { Button, IconButton } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { PagedList } from './components/PagedList'
import { THEMES, THEME_IDS } from './lib/themes'
import { usePreferences } from './stores/usePreferences'
import type { StudioCommand } from './components/CommandPalette'
import { LazyMotion, MotionConfig, useReducedMotion } from 'motion/react'
import * as m from 'motion/react-m'

const AppearanceSettings = lazy(()=>import('./components/AppearanceSettings').then(module=>({default:module.AppearanceSettings})))
const CommandPalette = lazy(()=>import('./components/CommandPalette').then(module=>({default:module.CommandPalette})))

const AnalyzePanel = lazy(() => import('./features/analyzer/AnalyzePanel').then(module => ({ default: module.AnalyzePanel })))
const ComparePanel = lazy(() => import('./features/compare/ComparePanel').then(module => ({ default: module.ComparePanel })))
const ErdPanel = lazy(() => import('./features/erd-editor/ErdPanel').then(module => ({ default: module.ErdPanel })))
const ExplainPanel = lazy(() => import('./features/explain/ExplainPanel').then(module => ({ default: module.ExplainPanel })))
// Panels that open on demand (inspector on selection, SQL and JSON by toggle) load their code with the
// workspace and get their own Suspense boundary, so opening one never blanks the whole workspace.
const loadJsonPanel = () => import('./features/json-editor/JsonPanel'), loadInspector = () => import('./features/schema-inspector/Inspector'), loadSqlPanel = () => import('./features/sql-generator/SqlPanel')
const JsonPanel = lazy(() => loadJsonPanel().then(module => ({ default: module.JsonPanel })))
const Inspector = lazy(() => loadInspector().then(module => ({ default: module.Inspector })))
const SqlPanel = lazy(() => loadSqlPanel().then(module => ({ default: module.SqlPanel })))
const PanelLoading = ({ className }: { className: string }) => <section className={`panel ${className} panel-loading`} aria-busy="true"><div className="workspace-loading"><span className="loader"/>Loading…</div></section>

const motionFeatures = () => import('./lib/motionFeatures').then(module => module.default)
export function App() { return <ErrorBoundary><MotionConfig reducedMotion="user"><LazyMotion features={motionFeatures} strict><Root /></LazyMotion></MotionConfig></ErrorBoundary> }

function Root() {
  const started = useAppStore(s => s.started); const notice = useAppStore(s => s.notice); const clearNotice = useAppStore(s => s.clearNotice); const notify = useAppStore(s => s.notify); const toProject = useAppStore(s => s.toProject); const loadProject = useAppStore(s => s.loadProject)
  const schema = useAppStore(s => s.schema); const jsonInput = useAppStore(s => s.jsonInput); const projectName = useAppStore(s => s.projectName); const snapshots = useAppStore(s => s.snapshots); const dialect = useAppStore(s => s.dialect); const diagram = useAppStore(s => s.diagram)
  const [hydrated, setHydrated] = useState(false)
  const [saveStatus, setSaveStatus] = useState('Saved locally')
  const [appearance,setAppearance]=useState(false)
  const openAppearance=useCallback(()=>setAppearance(true),[])
  const closeAppearance=useCallback(()=>setAppearance(false),[])
  const autosaveFailed = useRef(false)
  useEffect(() => { loadAutosave().then(saved => { if (saved) loadProject(saved); setHydrated(true) }).catch(() => { setHydrated(true); notify('error', 'Local autosave could not be read. You can still export project JSON.') }) }, [loadProject, notify])
  useEffect(() => { if (!hydrated || !started) return; setSaveStatus('Saving…'); const timer = setTimeout(() => { autosaveProject(toProject()).then(() => { autosaveFailed.current = false; setSaveStatus('Saved locally') }).catch(() => { setSaveStatus('Save failed'); if (!autosaveFailed.current) notify('error', 'Autosave failed. Export project JSON to avoid losing work.'); autosaveFailed.current = true }) }, 700); return () => clearTimeout(timer) }, [hydrated, started, schema, jsonInput, projectName, snapshots, dialect, diagram, toProject, notify])
  useEffect(() => { if (!notice) return; const timer = setTimeout(clearNotice, notice.kind==='error'?8000:3500); return () => clearTimeout(timer) }, [notice, clearNotice])
  const goHome = useCallback(async () => {
    try {
      await autosaveProject(useAppStore.getState().toProject())
      useAppStore.setState({ started: false, focusMode: false, notice: undefined })
      setSaveStatus('Saved locally')
    } catch { notify('error', 'Could not save your workspace. Save or export your project before returning home.') }
  }, [notify])
  if (!hydrated) return <div className="app-loading"><Brand/><span className="loader"/>Loading local workspace…</div>
  return <>{started?<Workspace saveStatus={saveStatus} onAppearance={openAppearance} onHome={goHome}/>:<Welcome onAppearance={openAppearance}/>}<Suspense fallback={null}>{appearance&&<AppearanceSettings onClose={closeAppearance}/>}</Suspense>{notice && <div className={`toast toast-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'} aria-live={notice.kind === 'error' ? 'assertive' : 'polite'}><span className="toast-icon">{notice.kind === 'success' ? <Check size={16}/> : <ShieldAlert size={16}/>}</span>{notice.message}<button aria-label="Dismiss notification" onClick={clearNotice}>×</button></div>}</>
}

const Workspace=memo(function Workspace({ saveStatus,onAppearance,onHome }: { saveStatus: string;onAppearance():void;onHome():void }) {
  const reduced = useReducedMotion()
  const name = useAppStore(s => s.projectName); const setName = useAppStore(s => s.setProjectName); const active = useAppStore(s => s.activeTab); const setActive = useAppStore(s => s.setActiveTab); const schema = useAppStore(s => s.schema); const newProject = useAppStore(s => s.newProject); const undo = useAppStore(s => s.undo); const redo = useAppStore(s => s.redo); const past = useAppStore(s => s.past); const future = useAppStore(s => s.future); const notify = useAppStore(s => s.notify); const toProject = useAppStore(s => s.toProject); const loadProject = useAppStore(s => s.loadProject)
  const [showProjects, setShowProjects] = useState(false); const importRef = useRef<HTMLInputElement>(null)
  const {showSource,showSql,sourceWidth,inspectorWidth,sqlHeight}=usePreferences(state=>state.panels);const setPanels=usePreferences(state=>state.setPanels)
  // The inspector is contextual: it opens for a selected table or relationship and otherwise leaves the canvas its space.
  const showInspector=useAppStore(s=>Boolean((s.selectedTableId&&s.schema.tables.some(table=>table.id===s.selectedTableId))||(s.selectedRelationshipId&&s.schema.relationships.some(edge=>edge.id===s.selectedRelationshipId))))
  const setShowSource=(value:boolean)=>setPanels({showSource:value});const setShowSql=(value:boolean)=>setPanels({showSql:value})
  const focusMode=useAppStore(s=>s.focusMode);const setFocusMode=useAppStore(s=>s.setFocusMode);const [commandsOpen,setCommandsOpen]=useState(false)
  const [windowSize,setWindowSize]=useState({width:window.innerWidth,height:window.innerHeight})
  useEffect(()=>{const update=()=>setWindowSize({width:window.innerWidth,height:window.innerHeight});window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update)},[])
  const sqlMaximum=Math.max(140,Math.min(500,windowSize.height-(windowSize.width<=900?520:468)))
  const visibleSqlHeight=Math.min(sqlHeight,sqlMaximum)
  const closeCommands=useCallback(()=>setCommandsOpen(false),[])
  const layoutPending=useAppStore(state=>state.layoutPending);const exportBusy=useAppStore(state=>state.diagramExportBusy)
  const closeProjects = useCallback(() => setShowProjects(false), [])
  useEffect(()=>{void loadJsonPanel();void loadInspector();void loadSqlPanel()},[])
  const resizeCleanup=useRef<()=>void>()
  useEffect(()=>()=>resizeCleanup.current?.(),[])
  const resize = (axis: 'source'|'sql'|'inspector', start: number) => {
    resizeCleanup.current?.()
    const initial = axis === 'source' ? sourceWidth : axis==='inspector'?inspectorWidth:visibleSqlHeight
    const key=axis==='source'?'sourceWidth':axis==='inspector'?'inspectorWidth':'sqlHeight'
    let frame=0;let next=initial
    const move = (event: PointerEvent) => {next=initial+(axis==='source'?event.clientX-start:axis==='inspector'?start-event.clientX:start-event.clientY);if(axis==='sql')next=Math.min(next,sqlMaximum);if(!frame)frame=requestAnimationFrame(()=>{frame=0;setPanels({[key]:next})})}
    const stop = () => { cancelAnimationFrame(frame);setPanels({[key]:next});window.removeEventListener('pointermove', move);window.removeEventListener('pointerup', stop);window.removeEventListener('pointercancel',stop);resizeCleanup.current=undefined }
    resizeCleanup.current=stop
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true });window.addEventListener('pointercancel',stop,{once:true})
  }
  useEffect(()=>{const key=(event:KeyboardEvent)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();event.stopPropagation();if(document.querySelector('[role="dialog"]:not(.command-dialog)'))return;setCommandsOpen(value=>!value)}else if(event.key==='Escape'&&focusMode&&!event.defaultPrevented&&!document.querySelector('[role="dialog"]')&&!(event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,[contenteditable="true"],.monaco-editor'))){setFocusMode(false)}};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true)},[focusMode,setFocusMode])
  const save = async () => { try { await saveProject(toProject()); notify('success', `Saved “${name}” locally.`) } catch { notify('error', 'The project could not be saved to browser storage. Export project JSON as a backup.') } }
  const importProject = (file?: File) => { if (!file) return; if (file.size > MAX_PROJECT_IMPORT_BYTES) { notify('error', 'Project imports are limited to 10 MB.'); return } const reader = new FileReader(); reader.onerror = () => notify('error', `Could not read ${file.name}.`); reader.onload = () => { try { loadProject(deserializeProject(String(reader.result))); notify('success', `Imported ${file.name}.`) } catch (e) { notify('error', e instanceof Error ? e.message : 'Could not import project.') } }; reader.readAsText(file) }
  const exportDiagram = (format: 'png'|'svg') => { if (!document.querySelector('#erd-export .react-flow__viewport')) { notify('error','Open the Design or Analyze view before exporting the ERD.'); return } window.dispatchEvent(new CustomEvent('schemagrid:export-diagram', { detail: format })) }
  const hasDiagram=(active==='design'||active==='analyze')&&schema.tables.length>0
  const dispatchDiagram=(action:string)=>window.dispatchEvent(new CustomEvent('schemagrid:diagram-command',{detail:action}))
  const commands:StudioCommand[]=[
    {id:'home',label:'Go to homepage',group:'Workspace',run:onHome},
    {id:'create',label:'Create Project',group:'Projects',run:()=>{if(confirm('Start a new project? Save or export your current project first.'))newProject()}},
    {id:'open',label:'Open Project',group:'Projects',run:()=>setShowProjects(true)}, {id:'save',label:'Save Project',group:'Projects',run:()=>void save()},
    {id:'generate',label:'Generate Schema',group:'Workspace',disabled:!useAppStore.getState().jsonInput.trim()||layoutPending,run:()=>useAppStore.getState().generate()},
    {id:'json',label:'Open JSON',group:'Workspace',run:()=>{setActive('design');setShowSource(true);setFocusMode(false)}},
    {id:'erd',label:'Open ERD',group:'Workspace',run:()=>setActive('design')},
    {id:'sql',label:'Open SQL',group:'Workspace',run:()=>{setShowSql(true);setFocusMode(false)}},
    ...(['explain','analyze','compare'] as const).map(tab=>({id:tab,label:`Open ${tab[0].toUpperCase()+tab.slice(1)}`,group:'Workspace',run:()=>{setActive(tab);setFocusMode(false)}})),
    {id:'layout',label:'Auto Layout',group:'Diagram',disabled:!hasDiagram||layoutPending,run:()=>dispatchDiagram('layout')},
    {id:'balanced',label:'Balanced Layout',group:'Diagram',disabled:!hasDiagram||layoutPending,run:()=>dispatchDiagram('balanced')},
    {id:'reset',label:'Reset View',group:'Diagram',disabled:!hasDiagram||layoutPending,run:()=>dispatchDiagram('reset')},
    {id:'focus',label:focusMode?'Exit Focus Mode':'Enter Focus Mode',group:'Diagram',run:()=>{setActive('design');setFocusMode(!focusMode)}},
    ...(['png','svg'] as const).map(format=>({id:format,label:`Export ${format.toUpperCase()}`,group:'Export',disabled:!hasDiagram||layoutPending||exportBusy,run:()=>exportDiagram(format)})),
    {id:'export-sql',label:'Export SQL',group:'Export',disabled:!schema.tables.length,run:()=>{const state=useAppStore.getState();downloadText(`${slugify(name)}-${state.dialect}.sql`,generateSql(schema,state.dialect).sql,'application/sql')}},
    {id:'appearance',label:'Open Appearance Settings',group:'Appearance',run:onAppearance},
    ...THEME_IDS.map(theme=>({id:theme,label:`Switch to ${THEMES[theme].name}`,group:'Appearance',run:()=>{usePreferences.getState().setTheme(theme);notify('info',`${THEMES[theme].name} appearance applied.`)}})),
  ]
  const tabs = [['design', 'Design', Network], ['explain', 'Explain', Sparkles], ['analyze', 'Analyze', ShieldAlert], ['compare', 'Compare', GitCompareArrows]] as const
  return <m.div initial={reduced ? false : {opacity:0}} animate={{opacity:1}} transition={{duration:.2}} className={`app-shell ${focusMode?'focus-mode':''}`}>
    <header className="topbar">
      <div className="topbar-start"><Brand onHome={onHome}/><span className="topbar-slash" aria-hidden="true">/</span><input className="project-name" value={name} onChange={e => setName(e.target.value)} aria-label="Project name" spellCheck={false}/><span className={`save-indicator ${saveStatus === 'Save failed' ? 'failed' : ''}`} title="Automatic browser storage"><span aria-hidden="true"/>{saveStatus}</span></div>
      <nav className="workspace-tabs" aria-label="Workspace views" role="tablist" onKeyDown={event => { if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return; const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')]; const index = items.indexOf(document.activeElement as HTMLButtonElement); const next = items[(index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]; next.focus(); next.click(); event.preventDefault() }}>{tabs.map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={active === id} aria-controls={`workspace-${id}`} tabIndex={active === id ? 0 : -1} onClick={() => {setFocusMode(false);setActive(id)}} className={active === id ? 'active' : ''}><Icon size={15} aria-hidden="true"/>{label}{id === 'analyze' && schema.tables.length > 0 && <span className="tab-dot" aria-hidden="true"/>}</button>)}</nav>
      <div className="topbar-actions">
        <div className="panel-toggles">{active === 'design' && <button className="panel-chip" aria-label="Toggle JSON source" aria-pressed={showSource} onClick={() => setShowSource(!showSource)}><Braces size={14} aria-hidden="true"/>JSON</button>}<button className="panel-chip" aria-label="Toggle SQL output" aria-pressed={showSql} onClick={() => setShowSql(!showSql)}><TerminalSquare size={14} aria-hidden="true"/>SQL</button></div>
        <span className="toolbar-divider" aria-hidden="true"/>
        <IconButton label="Undo" disabled={!past.length} onClick={undo}><Undo2 size={16}/></IconButton><IconButton label="Redo" disabled={!future.length} onClick={redo}><Redo2 size={16}/></IconButton>
        <span className="toolbar-divider" aria-hidden="true"/>
        <IconButton label="Open projects" onClick={() => setShowProjects(true)}><FolderOpen size={16}/></IconButton>
        <IconButton label="Save" onClick={save}><Save size={16}/></IconButton>
        <ExportMenu onErd={exportDiagram}/>
        <span className="toolbar-divider" aria-hidden="true"/>
        <IconButton label="Command palette" onClick={()=>setCommandsOpen(true)}><Search size={16}/></IconButton>
        <IconButton label="Appearance settings" onClick={onAppearance}><Palette size={16}/></IconButton>
      </div>
    </header>
    <input ref={importRef} aria-label="Import project file" hidden type="file" accept="application/json,.json" onChange={e => { importProject(e.target.files?.[0]); e.target.value = '' }}/>
    <main id={`workspace-${active}`} role="tabpanel" className={`workspace workspace-${active} ${showSql ? '' : 'sql-hidden'}`} style={{ '--source-width': `${sourceWidth}px`, '--inspector-width':`${inspectorWidth}px`, '--sql-height': `${visibleSqlHeight}px` } as CSSProperties}><Suspense fallback={<div className="panel workspace-loading"><span className="loader"/>Loading workspace tools…</div>}>
      {active === 'design' && <div className={`design-grid ${showSource ? '' : 'source-hidden'} ${showInspector ? '' : 'inspector-hidden'}`}>{showSource && <><Suspense fallback={<PanelLoading className="json-panel"/>}><JsonPanel/></Suspense><div className="source-resizer" role="separator" tabIndex={0} aria-label="Resize JSON panel" aria-orientation="vertical" aria-valuenow={sourceWidth} aria-valuemin={240} aria-valuemax={460} onPointerDown={event => { event.preventDefault(); resize('source', event.clientX) }} onKeyDown={event => { if(event.key === 'ArrowLeft' || event.key === 'ArrowRight') {setPanels({sourceWidth:sourceWidth+(event.key === 'ArrowRight'?20:-20)}); event.preventDefault()} }}/></>}<ErdPanel/>{showInspector && <><div className="inspector-resizer" role="separator" tabIndex={0} aria-label="Resize inspector panel" aria-orientation="vertical" aria-valuenow={inspectorWidth} aria-valuemin={260} aria-valuemax={460} onPointerDown={event=>{event.preventDefault();resize('inspector',event.clientX)}} onKeyDown={event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'){setPanels({inspectorWidth:inspectorWidth+(event.key==='ArrowLeft'?20:-20)});event.preventDefault()}}}/><Suspense fallback={<PanelLoading className="inspector"/>}><Inspector/></Suspense></>}</div>}
      {active === 'explain' && <ExplainPanel/>}
      {active === 'compare' && <ComparePanel/>}
      {active === 'analyze' && <div className="analyze-grid"><ErdPanel/><AnalyzePanel/></div>}
      {showSql && <><div className="sql-resizer" role="separator" tabIndex={0} aria-label="Resize SQL panel" aria-orientation="horizontal" aria-valuenow={visibleSqlHeight} aria-valuemin={140} aria-valuemax={sqlMaximum} onPointerDown={event => { event.preventDefault(); resize('sql',event.clientY) }} onKeyDown={event => { if(event.key === 'ArrowUp' || event.key === 'ArrowDown') {setPanels({sqlHeight:Math.min(sqlMaximum,visibleSqlHeight+(event.key==='ArrowUp'?20:-20))}); event.preventDefault()} }}/><Suspense fallback={<PanelLoading className="sql-panel"/>}><SqlPanel/></Suspense></>}
    </Suspense></main>
    {showProjects && <ProjectDialog onClose={closeProjects} onImport={() => importRef.current?.click()}/>}
    <Suspense fallback={null}>{commandsOpen&&<CommandPalette commands={commands} onClose={closeCommands}/>}</Suspense>
  </m.div>
})

function ExportMenu({ onErd }: { onErd(format: 'png'|'svg'): void }) {
  const exportBusy=useAppStore(s=>s.diagramExportBusy);const layoutPending=useAppStore(s=>s.layoutPending)
  const toProject = useAppStore(s => s.toProject); const schema = useAppStore(s => s.schema); const name = useAppStore(s => s.projectName)
  return <details className="export-menu"><summary className="btn btn-default"><Download size={15}/> Export <ChevronDown size={13}/></summary><div><span className="menu-label">PROJECT & SCHEMA</span><button onClick={() => downloadText(`${slugify(name)}.schemagrid.json`, JSON.stringify(toProject(), null, 2), 'application/json')}><Archive/> Project JSON</button><button onClick={() => downloadText(`${slugify(name)}-schema.json`, JSON.stringify(schema, null, 2), 'application/json')}><Download/> Schema JSON</button><span className="menu-label">SQL & DIAGRAM</span><button onClick={() => downloadText(`${slugify(name)}-postgresql.sql`, generateSql(schema,'postgresql').sql, 'application/sql')}>PG PostgreSQL SQL</button><button onClick={() => downloadText(`${slugify(name)}-mysql.sql`, generateSql(schema,'mysql').sql, 'application/sql')}>MY MySQL SQL</button><button disabled={exportBusy||layoutPending} title="Export every table and relationship" onClick={() => onErd('png')}>▣ ERD PNG · full diagram · 2×</button><button disabled={exportBusy||layoutPending} title="Export every table and relationship" onClick={() => onErd('svg')}>◇ ERD SVG · full diagram</button></div></details>
}

function ProjectDialog({ onClose, onImport }: { onClose(): void; onImport(): void }) {
  const [projects, setProjects] = useState<SchemaProject[]>([]); const load = useAppStore(s => s.loadProject); const loadExample = useAppStore(s => s.loadExample); const notify = useAppStore(s => s.notify)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null); const [renaming, setRenaming] = useState<string>(); const [draftName, setDraftName] = useState('')
  const refresh = useCallback(() => listProjects().then(items => setProjects(items.reverse())).catch(() => notify('error','Could not read local projects.')), [notify])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { const previous = document.activeElement as HTMLElement; closeRef.current?.focus(); const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); if (event.key === 'Tab') { const controls = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,[tabindex="0"]') ?? [])]; const first = controls[0]; const last = controls.at(-1); if(event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if(!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus()} } }; document.addEventListener('keydown', escape); return () => { document.removeEventListener('keydown', escape); previous?.focus() } }, [onClose])
  const rename = async (project: SchemaProject) => { if(!draftName.trim()) return; try { await saveProject({ ...project, name: draftName.trim(), updatedAt: new Date().toISOString() }); if(useAppStore.getState().projectId === project.id) useAppStore.getState().setProjectName(draftName.trim()); setRenaming(undefined); await refresh(); notify('success','Project renamed.') } catch {notify('error','Project could not be renamed.')} }
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="projects-title"><header><div><FolderOpen/><div><h2 id="projects-title">Local projects</h2><p>Your models, saved in this browser.</p></div></div><button ref={closeRef} aria-label="Close local projects" onClick={onClose}>×</button></header><div className="modal-body">{projects.length === 0 ? <div className="modal-empty"><FolderOpen size={28}/><strong>No saved projects yet</strong><p>Save a project to keep a named version. Your working model is autosaved.</p></div> : <PagedList items={projects} label="projects" searchText={project=>project.name} renderItem={project => <article key={project.id}><span className="project-icon"><Network size={19}/></span><div>{renaming === project.id ? <input autoFocus className="input" aria-label={`Rename ${project.name}`} value={draftName} onChange={event => setDraftName(event.target.value)} onKeyDown={event => { if(event.key === 'Enter') void rename(project) }}/>: <strong>{project.name}</strong>}<span>{project.schema.tables.length} tables · Updated {new Date(project.updatedAt).toLocaleString()}</span><small>{project.schema.relationships.length} relationships · Saved locally</small></div><div className="project-row-actions">{renaming === project.id ? <Button onClick={() => void rename(project)}>Apply</Button> : <><Button onClick={() => { load(project); notify('success',`Opened “${project.name}”.`); onClose() }}>Open</Button><IconButton label={`Rename ${project.name}`} onClick={() => {setRenaming(project.id);setDraftName(project.name)}}><Pencil size={14}/></IconButton></>}<IconButton label={`Export ${project.name}`} onClick={() => downloadText(`${slugify(project.name)}.schemagrid.json`,JSON.stringify(project,null,2),'application/json')}><Download size={14}/></IconButton><IconButton label={`Delete ${project.name}`} onClick={async () => { if (confirm(`Permanently delete “${project.name}” from this browser?`)) { try { await deleteProject(project.id); await refresh(); notify('success', `Deleted “${project.name}”.`) } catch { notify('error', `Could not delete “${project.name}”.`) } } }}><Trash2 size={14}/></IconButton></div></article>}/>}</div><footer><div className="panel-actions"><Button onClick={onImport}><Upload size={14}/> Import project JSON</Button><select className="toolbar-select" aria-label="Load example" defaultValue="" onChange={event => { const id = event.target.value; if (id) { loadExample(id); onClose() } }}><option value="" disabled>Load example…</option>{examples.map(example => <option value={example.id} key={example.id}>{example.name}</option>)}</select><Button onClick={() => {if(confirm('Create a new workspace? The current workspace is autosaved.')){useAppStore.getState().newProject();onClose()}}}><Plus size={14}/> Create</Button></div><Button variant="primary" onClick={onClose}>Done</Button></footer></div></div>
}
