import { Download, FolderOpen, Network, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useState, type RefObject } from 'react'
import { examples } from '../examples'
import { MAX_PROJECT_IMPORT_BYTES, deleteProject, deserializeProject, listProjects, saveProject } from '../features/project-manager/persistence'
import { downloadText, slugify } from '../lib/download'
import type { SchemaProject } from '../models/schema'
import { useAppStore } from '../stores/useAppStore'
import { PagedList } from './PagedList'
import { StudioDialog } from './StudioDialog'
import { Button, IconButton } from './ui'

export function ProjectFileInput({ inputRef }: { inputRef: RefObject<HTMLInputElement> }) {
  const importFile = (file?: File) => {
    if (!file) return
    const { loadProject, notify } = useAppStore.getState()
    if (file.size > MAX_PROJECT_IMPORT_BYTES) { notify('error','Project imports are limited to 10 MB.'); return }
    const reader = new FileReader()
    reader.onerror = () => notify('error', `Could not read ${file.name}.`)
    reader.onload = () => {
      try { loadProject(deserializeProject(String(reader.result))); notify('success', `Imported ${file.name}.`) }
      catch (error) { notify('error', error instanceof Error ? error.message : 'Could not import project.') }
    }
    reader.readAsText(file)
  }
  return <input ref={inputRef} aria-label="Import project file" hidden type="file" accept="application/json,.json" onChange={event => { importFile(event.target.files?.[0]); event.target.value = '' }}/>
}

export function ProjectRow({project,refresh,onOpen}:{project:SchemaProject;refresh():Promise<void>;onOpen?():void}) {
  const [renaming,setRenaming] = useState(false)
  const [draftName,setDraftName] = useState(project.name)
  const {notify,loadProject} = useAppStore.getState()
  const rename = async () => {
    const name = draftName.trim()
    if (!name) return
    try {
      await saveProject({...project,name,updatedAt:new Date().toISOString()})
      if (useAppStore.getState().projectId === project.id) useAppStore.getState().setProjectName(name)
      setRenaming(false); await refresh(); notify('success','Project renamed.')
    } catch { notify('error','Project could not be renamed.') }
  }
  const remove = async () => {
    if (!confirm(`Permanently delete “${project.name}” from this browser?`)) return
    try { await deleteProject(project.id); await refresh(); notify('success',`Deleted “${project.name}”.`) }
    catch { notify('error', `Could not delete “${project.name}”.`) }
  }
  return <article className="project-entry">
    <span className="project-icon"><Network size={19}/></span>
    <div className="project-entry-meta">
      {renaming ? <input autoFocus className="input" aria-label={`Rename ${project.name}`} value={draftName} onChange={event=>setDraftName(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')void rename(); if(event.key==='Escape'){event.stopPropagation();setRenaming(false)}}}/> : <strong>{project.name}</strong>}
      <span>{project.schema.tables.length} tables · {project.schema.relationships.length} relationships</span>
      <small>Updated {new Date(project.updatedAt).toLocaleString()}</small>
    </div>
    <div className="project-row-actions">
      {renaming ? <Button onClick={()=>void rename()}>Apply</Button> : <><Button onClick={()=>{loadProject(project);notify('success',`Opened “${project.name}”.`);onOpen?.()}}>Open</Button><IconButton label={`Rename ${project.name}`} onClick={()=>{setDraftName(project.name);setRenaming(true)}}><Pencil size={14}/></IconButton></>}
      <IconButton label={`Export ${project.name}`} onClick={()=>downloadText(`${slugify(project.name)}.schemagrid.json`,JSON.stringify(project,null,2),'application/json')}><Download size={14}/></IconButton>
      <IconButton label={`Delete ${project.name}`} onClick={()=>void remove()}><Trash2 size={14}/></IconButton>
    </div>
  </article>
}

export function ProjectDialog({onClose,onImport}:{onClose():void;onImport():void}) {
  const [projects,setProjects] = useState<SchemaProject[]>([])
  const notify = useAppStore(state=>state.notify)
  const refresh = useCallback(async () => {
    try { setProjects((await listProjects()).reverse()) }
    catch { notify('error','Could not read local projects.') }
  },[notify])
  useEffect(()=>{void refresh()},[refresh])
  return <StudioDialog title="Local projects" description="Open and manage projects saved in this browser." onClose={onClose} className="projects-dialog modal">
    <div className="modal-body">
      {projects.length ? <PagedList items={projects} label="projects" searchText={project=>project.name} renderItem={project=><ProjectRow key={project.id} project={project} refresh={refresh} onOpen={onClose}/>}/> : <div className="modal-empty"><FolderOpen size={28}/><strong>No saved projects yet</strong><p>Save your workspace to keep a named project here.</p></div>}
    </div>
    <footer><div className="panel-actions">
      <Button onClick={onImport}><Upload size={14}/> Import project JSON</Button>
      <select className="toolbar-select" aria-label="Load example" defaultValue="" onChange={event=>{const id=event.target.value;if(id){useAppStore.getState().loadExample(id);onClose()}}}><option value="" disabled>Load example…</option>{examples.map(example=><option key={example.id} value={example.id}>{example.name}</option>)}</select>
      <Button onClick={()=>{if(confirm('Create a new workspace? The current workspace is autosaved.')){useAppStore.getState().newProject();onClose()}}}><Plus size={14}/> Create</Button>
    </div><Button variant="primary" onClick={onClose}>Done</Button></footer>
  </StudioDialog>
}
