import { ArrowRight, ArrowUpRight, BookOpen, Braces, Database, Folder, Hotel, KeyRound, Layers3, Link2, Monitor, Network, Palette, Plus, ShoppingBag, Table2, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import * as m from 'motion/react-m'
import { useReducedMotion } from 'motion/react'
import { examples } from '../examples'
import { listProjects } from '../features/project-manager/persistence'
import type { SchemaProject } from '../models/schema'
import { useAppStore } from '../stores/useAppStore'
import { PagedList } from './PagedList'
import { ProjectFileInput, ProjectRow } from './ProjectDialog'
import { Button, IconButton } from './ui'

const sampleIcons = [ShoppingBag, BookOpen, Hotel]
const previewTables = [
  { name: 'customers', columns: [['id', 'integer'], ['name', 'string'], ['email', 'string']] },
  { name: 'orders', columns: [['id', 'integer'], ['customer_id', 'integer'], ['total', 'decimal']] },
  { name: 'items', columns: [['id', 'integer'], ['order_id', 'integer'], ['quantity', 'integer']] },
] as const

function SchemaPreview() {
  const [selected, select] = useState(1)
  const reduced = useReducedMotion()
  const activeWire = (other: number) => selected === 1 || selected === other ? 'active' : undefined
  return <m.figure className="schema-preview" aria-label="Interactive commerce schema preview"
    initial={reduced ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
    transition={{ delay: .16, duration: .46, ease: [.2, .8, .2, 1] }}>
    <div className="preview-source">
      <div className="preview-heading"><Braces size={15}/> commerce.json</div>
      <pre aria-label="Sample commerce JSON"><code><span>{'{\n  "customers": [{\n'}</span>{'    "id": '}<b>1</b>{', "name": '}<b>"Maya"</b>{',\n    "email": '}<b>"m@shop.test"</b>{'\n  }],\n'}<span>{'  "orders": [{\n'}</span>{'    "id": '}<b>1001</b>{', "total": '}<b>125</b>{',\n    "customer_id": '}<b>1</b>{',\n    "items": [{ "id": '}<b>1</b>{',\n      "quantity": '}<b>2</b>{' }]\n  }]\n}'}</code></pre>
    </div>
    <div className="preview-diagram">
      <div className="preview-heading"><Network size={15}/> Commerce diagram<span>Interactive preview</span></div>
      <div className="preview-stage">
        <svg className="preview-wire preview-wire-wide" viewBox="0 0 840 236" preserveAspectRatio="none" aria-hidden="true">
          <path className={activeWire(0)} d="M233 115 H264 Q273 115 273 110 Q273 106 282 106 H320"/>
          <path className={activeWire(2)} d="M519 82 H553 Q563 82 563 92 V154 Q563 164 573 164 H607"/>
          <g><circle cx="233" cy="115" r="3"/><circle cx="320" cy="106" r="3"/><circle cx="519" cy="82" r="3"/><circle cx="607" cy="164" r="3"/></g>
        </svg>
        <svg className="preview-wire preview-wire-compact" viewBox="0 0 600 345" preserveAspectRatio="none" aria-hidden="true">
          <path className={activeWire(0)} d="M288 92 H297 Q304 92 304 99 V177 Q304 184 311 184 H321"/>
          <path className={activeWire(2)} d="M321 152 H303 Q296 152 296 159 V282 Q296 289 289 289 H288"/>
          <g><circle cx="288" cy="92" r="3"/><circle cx="321" cy="184" r="3"/><circle cx="321" cy="152" r="3"/><circle cx="288" cy="289" r="3"/></g>
        </svg>
        {previewTables.map((table, index) => <m.div key={table.name} data-selected={index === selected}
          className={`preview-entity entity-${index}`}
          initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }}
          transition={{ delay: .26 + index * .075, duration: .34 }}>
          <button type="button" className="preview-entity-head" aria-label={`Inspect ${table.name} preview`}
            aria-pressed={index === selected} onClick={() => select(index)}><Table2 aria-hidden="true"/>{table.name}</button>
          {table.columns.map(([name, type], field) => <span className="preview-field" key={name}>
            {field === 0 ? <KeyRound aria-hidden="true"/> : name.endsWith('_id') ? <Link2 aria-hidden="true"/> : <i/>}<span>{name}</span><small>{type}</small>
          </span>)}
        </m.div>)}
      </div>
      <div className="preview-footer"><span>3 tables <i/> 2 relationships</span><span className="preview-selection" aria-live="polite"><Table2 size={13} aria-hidden="true"/>{previewTables[selected].name}</span></div>
    </div>
  </m.figure>
}

export function Welcome({ onAppearance }: { onAppearance(): void }) {
  const reduced = useReducedMotion()
  const setStarted = useAppStore(s => s.setStarted)
  const loadExample = useAppStore(s => s.loadExample)
  const hasProject = useAppStore(s => s.schema.tables.length > 0)
  const notify = useAppStore(s => s.notify)
  const [projects, setProjects] = useState<SchemaProject[]>([])
  const [ready, setReady] = useState(false)
  const [tab, setTab] = useState<'saved' | 'examples'>()
  const importRef = useRef<HTMLInputElement>(null)
  const libraryRef = useRef<HTMLElement>(null)
  const refresh = useCallback(async () => {
    try { const items = await listProjects(); setProjects(items.reverse()) }
    catch { notify('error', 'Could not read local projects.') }
    finally { setReady(true) }
  }, [notify])
  useEffect(() => { void refresh() }, [refresh])
  const currentTab = tab ?? (projects.length ? 'saved' : 'examples')
  const openLibrary = (next: 'saved' | 'examples') => {
    setTab(next)
    libraryRef.current?.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' })
    libraryRef.current?.focus({ preventScroll: true })
  }
  const reveal = (delay: number) => ({
    initial: reduced ? false as const : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { delay, duration: .4, ease: 'easeOut' as const },
  })
  return <main className="welcome">
    <header className="home-header"><div className="home-container">
      <Brand/><nav aria-label="Home navigation">
        <button onClick={() => openLibrary('saved')}>Projects</button>
        <button onClick={() => openLibrary('examples')}>Examples</button>
        <IconButton label="Appearance settings" onClick={onAppearance}><Palette size={17}/></IconButton>
      </nav>
    </div></header>
    <div className="home-container">
      <section className="studio-hero" aria-labelledby="home-title">
        <div className="studio-intro">
          <m.h1 id="home-title" {...reveal(0)}>Turn JSON into a database <em>you can see.</em></m.h1>
          <m.p {...reveal(.055)}>Generate tables and relationships from JSON, refine the diagram, and export PostgreSQL or MySQL.</m.p>
          <m.div className="hero-actions" {...reveal(.11)}>
            <Button variant="primary" onClick={() => setStarted(true)}>{hasProject ? 'Resume project' : 'Start designing'}<ArrowRight size={16}/></Button>
            <Button onClick={() => loadExample('commerce')}>Explore an example<ArrowUpRight size={15}/></Button>
          </m.div>
        </div>
        <SchemaPreview/>
      </section>
      <m.section ref={libraryRef} tabIndex={-1} className="project-library" aria-labelledby="library-title" {...reveal(.18)}>
        <div className="library-head">
          <div><h2 id="library-title">Project library</h2><p><Monitor size={13}/> Stored in this browser</p></div>
          <div className="library-tabs" role="group" aria-label="Project library views">
            <button aria-pressed={currentTab === 'saved'} onClick={() => setTab('saved')}><Folder size={15}/>Saved projects {ready && <span>{projects.length}</span>}</button>
            <button aria-pressed={currentTab === 'examples'} onClick={() => setTab('examples')}><Layers3 size={15}/>Examples <span>{examples.length}</span></button>
          </div>
          <Button onClick={() => importRef.current?.click()}><Upload size={14}/>Import project</Button>
        </div>
        {currentTab === 'examples' ? <div className="sample-projects">
          {examples.map((example, index) => { const Icon = sampleIcons[index] ?? Database; return <button className="sample-project" key={example.id} onClick={() => loadExample(example.id)}>
            <span className="sample-icon"><Icon size={21}/></span>
            <strong>{example.name}</strong><span className="sample-description">{example.description}</span>
            <span className="sample-footer"><ArrowUpRight size={16} aria-hidden="true"/></span>
          </button> })}
        </div> : <div className="saved-library">{projects.length ? <PagedList items={projects} label="saved projects" searchText={project => project.name} renderItem={project => <ProjectRow key={project.id} project={project} refresh={refresh}/>}/> :
          <div className="no-projects"><Folder size={23}/><div><strong>{ready ? 'No saved projects yet' : 'Loading projects…'}</strong>{ready && <p>Save a project from the workspace to find it here.</p>}</div><Button onClick={() => setStarted(true)}><Plus size={14}/>Open workspace</Button></div>}
        </div>}
      </m.section>
    </div>
    <ProjectFileInput inputRef={importRef}/>
  </main>
}

export function Brand({ onHome }: { onHome?: () => void }) {
  const content = <><img className="brand-symbol hero-brand-art" alt="" width="30" height="30" src="/brand/schemagrid-mark.png"/><strong>SchemaGrid</strong></>
  return onHome ? <button type="button" className="brand brand-home" onClick={onHome} aria-label="SchemaGrid — Back to home" title="Back to home">{content}</button> : <div className="brand">{content}</div>
}
