import { Archive, BookOpenText, Check, ChevronDown, Download, FolderOpen, GitCompareArrows, Network, Palette, PanelLeft, PanelRight, Redo2, Save, Search, ShieldAlert, TerminalSquare, Undo2 } from 'lucide-react'
import { CSSProperties, Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react'
import { autosaveProject, loadAutosave, saveProject } from './features/project-manager/persistence'
import { generateSql } from './features/sql-generator/generate'
import { downloadText, slugify } from './lib/download'
import { useAppStore } from './stores/useAppStore'
import { Brand, Welcome } from './components/Welcome'
import { IconButton } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ProjectDialog, ProjectFileInput } from './components/ProjectDialog'
import { PanelDrawer, PanelSeparator } from './components/WorkspacePanels'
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
  const name = useAppStore(s => s.projectName); const setName = useAppStore(s => s.setProjectName); const active = useAppStore(s => s.activeTab); const setActive = useAppStore(s => s.setActiveTab); const schema = useAppStore(s => s.schema); const newProject = useAppStore(s => s.newProject); const undo = useAppStore(s => s.undo); const redo = useAppStore(s => s.redo); const past = useAppStore(s => s.past); const future = useAppStore(s => s.future); const notify = useAppStore(s => s.notify); const toProject = useAppStore(s => s.toProject)
  const [showProjects, setShowProjects] = useState(false); const importRef = useRef<HTMLInputElement>(null)
  const {showSource:sourcePreference,showInspector:inspectorPreference,showSql,sourceWidth,inspectorWidth,sqlHeight}=usePreferences(state=>state.panels)
  const setPanels=usePreferences(state=>state.setPanels)
  const focusMode=useAppStore(s=>s.focusMode);const setFocusMode=useAppStore(s=>s.setFocusMode);const [commandsOpen,setCommandsOpen]=useState(false)
  const [windowSize,setWindowSize]=useState(()=>({width:window.innerWidth,height:window.innerHeight}))
  const compact=windowSize.width<=1100
  const [drawer,setDrawer]=useState<'source'|'inspector'|null>(null)
  const [inspectorDismissed,setInspectorDismissed]=useState(false)
  const selection=useAppStore(state=>state.selectedTableId??state.selectedRelationshipId)
  const showSource=compact ? drawer==='source' : sourcePreference
  const showInspector=compact ? drawer==='inspector' : inspectorPreference && (!inspectorDismissed || Boolean(selection))
  const setShowSource=(open:boolean)=>compact ? setDrawer(open?'source':null) : setPanels({showSource:open})
  const setShowInspector=(open:boolean)=>{
    setInspectorDismissed(false)
    if(compact)setDrawer(open?'inspector':null)
    else setPanels({showInspector:open})
  }
  const closeInspector=()=>{
    setInspectorDismissed(true)
    useAppStore.getState().selectTable(undefined)
    setDrawer(null)
  }
  const setShowSql=(value:boolean)=>setPanels({showSql:value})
  useEffect(()=>{
    const update=()=>{setWindowSize({width:window.innerWidth,height:window.innerHeight});if(window.innerWidth>1100)setDrawer(null)}
    window.addEventListener('resize',update)
    const unsubscribe=useAppStore.subscribe((next,previous)=>{
      if(next.layoutPending && next.schema!==previous.schema && (next.interactionOrigin==='INITIAL_GENERATION'||next.interactionOrigin==='PROJECT_RESTORE'))setDrawer(null)
    })
    return ()=>{window.removeEventListener('resize',update);unsubscribe()}
  },[])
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
  const exportDiagram = (format: 'png'|'svg') => { if (!document.querySelector('#erd-export .react-flow__viewport')) { notify('error','Open the Design or Analyze view before exporting the ERD.'); return } window.dispatchEvent(new CustomEvent('schemagrid:export-diagram', { detail: format })) }
  const hasDiagram=(active==='design'||active==='analyze')&&schema.tables.length>0
  const dispatchDiagram=(action:string)=>window.dispatchEvent(new CustomEvent('schemagrid:diagram-command',{detail:action}))
  const commands:StudioCommand[]=[
    {id:'system-theme',label:'Use system appearance',group:'Appearance',run:()=>usePreferences.getState().setTheme('system')},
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
  const tabs = [['design', 'Design', Network], ['explain', 'Explain', BookOpenText], ['analyze', 'Analyze', ShieldAlert], ['compare', 'Compare', GitCompareArrows]] as const
  const sourceToggle = useRef<HTMLButtonElement>(null)
  const inspectorToggle = useRef<HTMLButtonElement>(null)
  const sourcePanel = <Suspense fallback={<PanelLoading className="json-panel"/>}><JsonPanel onClose={()=>{
    setShowSource(false)
    if (!compact) sourceToggle.current?.focus()
  }}/></Suspense>
  const inspectorPanel = <Suspense fallback={<PanelLoading className="inspector"/>}><Inspector onClose={()=>{
    closeInspector()
    if (!compact) inspectorToggle.current?.focus()
  }}/></Suspense>
  return <div className={`app-shell ${focusMode?'focus-mode':''}`}>
    <m.header className="topbar" initial={reduced ? false : {opacity:0}} animate={{opacity:1}} transition={{duration:.18}}>
      <div className="topbar-start">
        <Brand onHome={onHome}/>
        <div className="project-identity">
          <input className="project-name" value={name} onChange={e => setName(e.target.value)} aria-label="Project name" spellCheck={false}/>
          <span className={`save-indicator ${saveStatus === 'Save failed' ? 'failed' : ''}`} title="Automatic browser storage"><span aria-hidden="true"/>{saveStatus}</span>
        </div>
      </div>

      <div className="topbar-actions">

        <IconButton label="Undo" disabled={!past.length} onClick={undo}><Undo2 size={16}/></IconButton><IconButton label="Redo" disabled={!future.length} onClick={redo}><Redo2 size={16}/></IconButton>
        <span className="toolbar-divider" aria-hidden="true"/>
        <IconButton label="Open projects" onClick={() => setShowProjects(true)}><FolderOpen size={16}/></IconButton>
        <IconButton label="Save" onClick={save}><Save size={16}/></IconButton>
        <ExportMenu onErd={exportDiagram}/>
        <span className="toolbar-divider" aria-hidden="true"/>
        <button type="button" className="btn command-trigger" aria-label="Command palette"
          title={`Command palette (${navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'})`}
          onClick={()=>setCommandsOpen(true)}><Search size={15} aria-hidden="true"/><span>Command palette</span></button>
        <IconButton label="Appearance settings" onClick={onAppearance}><Palette size={16}/></IconButton>
      </div>
    </m.header>
    <div className="workspace-bar">
      <nav className="workspace-tabs" aria-label="Workspace views" role="tablist" onKeyDown={event => { if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return; const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')]; const index = items.indexOf(document.activeElement as HTMLButtonElement); const next = items[(index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]; next.focus(); next.click(); event.preventDefault() }}>{tabs.map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={active === id} aria-controls={`workspace-${id}`} tabIndex={active === id ? 0 : -1} onClick={() => {setFocusMode(false);setActive(id)}} className={active === id ? 'active' : ''}><Icon size={15} aria-hidden="true"/>{label}{id === 'analyze' && schema.tables.length > 0 && <span className="tab-dot" aria-hidden="true"/>}</button>)}</nav>
      <div className="panel-toggles" role="group" aria-label="Workspace panels">
        {active==='design'&&<button ref={sourceToggle} type="button" className="panel-chip" title="Toggle JSON source" aria-label="Toggle JSON source" aria-pressed={showSource&&!focusMode} onClick={()=>{setFocusMode(false);setShowSource(!showSource||focusMode)}}><PanelLeft size={15}/><span>JSON</span></button>}
        <button type="button" className="panel-chip" title="Toggle SQL output" aria-label="Toggle SQL output" aria-pressed={showSql&&!focusMode} onClick={()=>{setFocusMode(false);setShowSql(!showSql||focusMode)}}><TerminalSquare size={15}/><span>SQL</span></button>
        {active==='design'&&<button ref={inspectorToggle} type="button" className="panel-chip" title="Toggle inspector" aria-label="Toggle inspector" aria-pressed={showInspector&&!focusMode} onClick={()=>{setFocusMode(false);setShowInspector(!showInspector||focusMode)}}><PanelRight size={15}/><span>Inspector</span></button>}
      </div>
    </div>
    <ProjectFileInput inputRef={importRef}/>
    <main id={`workspace-${active}`} role="tabpanel" className={`workspace workspace-${active} ${showSql ? '' : 'sql-hidden'}`} style={{ '--source-width': `${sourceWidth}px`, '--inspector-width':`${inspectorWidth}px`, '--sql-height': `${visibleSqlHeight}px` } as CSSProperties}><Suspense fallback={<div className="panel workspace-loading"><span className="loader"/>Loading workspace tools…</div>}>
      {active==='design'&&<div className={`design-grid ${showSource&&!compact?'':'source-hidden'} ${showInspector&&!compact?'':'inspector-hidden'}`}>
        {showSource&&!compact&&<>{sourcePanel}<PanelSeparator axis="source" value={sourceWidth} onDrag={position=>resize('source',position)} onStep={delta=>setPanels({sourceWidth:sourceWidth+delta})}/></>}
        <ErdPanel/>
        {showInspector&&!compact&&<><PanelSeparator axis="inspector" value={inspectorWidth} onDrag={position=>resize('inspector',position)} onStep={delta=>setPanels({inspectorWidth:inspectorWidth+delta})}/>{inspectorPanel}</>}
        {compact&&!focusMode&&<>
          <PanelDrawer side="source" open={drawer==='source'} onClose={()=>setDrawer(null)}>{sourcePanel}</PanelDrawer>
          <PanelDrawer side="inspector" open={drawer==='inspector'} onClose={()=>setDrawer(null)}>{inspectorPanel}</PanelDrawer>
        </>}
      </div>}
      {active === 'explain' && <ExplainPanel/>}
      {active === 'compare' && <ComparePanel/>}
      {active === 'analyze' && <div className="analyze-grid"><ErdPanel/><AnalyzePanel/></div>}
      {showSql && <><PanelSeparator axis="sql" value={visibleSqlHeight} max={sqlMaximum} onDrag={position=>resize('sql',position)} onStep={delta=>setPanels({sqlHeight:Math.min(sqlMaximum,visibleSqlHeight+delta)})}/><Suspense fallback={<PanelLoading className="sql-panel"/>}><SqlPanel/></Suspense></>}
    </Suspense></main>
    {showProjects && <ProjectDialog onClose={closeProjects} onImport={() => importRef.current?.click()}/>}
    <Suspense fallback={null}>{commandsOpen&&<CommandPalette commands={commands} onClose={closeCommands}/>}</Suspense>
  </div>
})

function ExportMenu({ onErd }: { onErd(format: 'png'|'svg'): void }) {
  const exportBusy=useAppStore(s=>s.diagramExportBusy);const layoutPending=useAppStore(s=>s.layoutPending)
  const toProject = useAppStore(s => s.toProject); const schema = useAppStore(s => s.schema); const name = useAppStore(s => s.projectName)
  const menuRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const menu = menuRef.current
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false
    }
    window.addEventListener('pointerdown', closeOutside, true)
    return () => window.removeEventListener('pointerdown', closeOutside, true)
  }, [])
  return <details ref={menuRef} className="export-menu" onKeyDown={event => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return
    event.preventDefault()
    event.currentTarget.open = false
    event.currentTarget.querySelector('summary')?.focus()
  }}>
    <summary className="btn btn-default" aria-label="Export"><Download size={15}/> Export <ChevronDown size={13}/></summary>
    <div>
      <span className="menu-label">Project &amp; schema</span>
      <button onClick={() => downloadText(`${slugify(name)}.schemagrid.json`, JSON.stringify(toProject(), null, 2), 'application/json')}><Archive/> Project JSON</button>
      <button onClick={() => downloadText(`${slugify(name)}-schema.json`, JSON.stringify(schema, null, 2), 'application/json')}><Download/> Schema JSON</button>
      <span className="menu-label">SQL &amp; diagram</span>
      <button onClick={() => downloadText(`${slugify(name)}-postgresql.sql`, generateSql(schema,'postgresql').sql, 'application/sql')}><TerminalSquare/> PostgreSQL SQL</button>
      <button onClick={() => downloadText(`${slugify(name)}-mysql.sql`, generateSql(schema,'mysql').sql, 'application/sql')}><TerminalSquare/> MySQL SQL</button>
      <button disabled={exportBusy||layoutPending} title="Export every table and relationship" onClick={() => onErd('png')}><Download/> ERD PNG · full diagram · 2×</button>
      <button disabled={exportBusy||layoutPending} title="Export every table and relationship" onClick={() => onErd('svg')}><Download/> ERD SVG · full diagram</button>
    </div>
  </details>
}
