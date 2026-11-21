import { SchemaEditor as Editor } from '../../components/SchemaEditor'
import { AlertCircle, Braces, CheckCircle2, Eraser, FileJson, PanelLeftClose, Play, WandSparkles } from 'lucide-react'
import { useDeferredValue, useMemo, useRef } from 'react'
import { useAppStore } from '../../stores/useAppStore'
import { Button, IconButton } from '../../components/ui'
import { getSchemaEditorTheme, mountSchemaEditor } from '../../lib/editorTheme'

export function JsonPanel({onClose}:{onClose():void}) {
  const value = useAppStore(s => s.jsonInput); const warnings = useAppStore(s => s.schema.warnings); const setValue = useAppStore(s => s.setJsonInput); const generate = useAppStore(s => s.generate); const notify = useAppStore(s => s.notify)
  const inputRef = useRef<HTMLInputElement>(null)
  const initialTheme=useRef(getSchemaEditorTheme()).current
  const deferredValue = useDeferredValue(value)
  const syntax = useMemo(() => {
    if (!deferredValue.trim()) return { kind: 'empty' as const, message: 'Add JSON to begin' }
    try { JSON.parse(deferredValue); return { kind: 'valid' as const, message: 'Valid JSON' } }
    catch (error) { return { kind: 'invalid' as const, message: error instanceof Error ? error.message : 'Invalid JSON syntax.' } }
  }, [deferredValue])
  const checking = deferredValue !== value
  const format = () => { try { setValue(JSON.stringify(JSON.parse(value), null, 2)); notify('success', 'JSON formatted.') } catch (e) { notify('error', e instanceof Error ? e.message : 'Invalid JSON.') } }
  const importFile = (file?: File) => { if (!file) return; if (file.size > 5_000_000) { notify('error', 'Please choose a JSON file smaller than 5 MB.'); return } const reader = new FileReader(); reader.onerror = () => notify('error', `Could not read ${file.name}.`); reader.onload = () => { const text = String(reader.result ?? ''); try { JSON.parse(text); setValue(text); notify('success', `Imported ${file.name}.`) } catch { notify('error', `${file.name} does not contain valid JSON.`) } }; reader.readAsText(file) }
  return <section className="panel json-panel">
    <header className="panel-header"><div><Braces size={16}/><strong>JSON source</strong></div><div className="panel-actions"><IconButton label="Close JSON source" onClick={onClose}><PanelLeftClose size={15}/></IconButton></div></header>
    <div className="source-filebar"><span><FileJson size={14}/> source.json</span><div className="panel-actions"><IconButton label="Import JSON" onClick={() => inputRef.current?.click()}><FileJson size={15}/></IconButton><IconButton label="Format JSON" disabled={!value.trim()} onClick={format}><WandSparkles size={15}/></IconButton><IconButton label="Clear editor" disabled={!value} onClick={() => setValue('')}><Eraser size={15}/></IconButton></div></div>
    <input ref={inputRef} type="file" accept="application/json,.json" hidden onChange={e => { importFile(e.target.files?.[0]); e.target.value = '' }}/>
    <div className="editor-wrap"><Editor height="100%" language="json" value={value} onChange={v => setValue(v ?? '')} theme={initialTheme} onMount={mountSchemaEditor} loading={<div className="editor-loading" role="status">Loading JSON editor…</div>} options={{ ariaLabel: 'JSON source editor', minimap: { enabled: false }, fontSize: 13, lineHeight: 22, fontFamily: "'Geist Mono', 'Cascadia Code', Consolas, monospace", tabSize: 2, automaticLayout: true, scrollBeyondLastLine: false, wordWrap: 'on', padding: { top: 16, bottom: 16 } }}/>{!value && <div className="editor-empty-hint"><Braces size={24}/><strong>Your data starts here</strong><span>Paste JSON, import a file, or load an example.</span></div>}</div>
    {!checking && syntax.kind === 'invalid' && <div className="editor-diagnostic" role="status"><AlertCircle size={15}/><span>{syntax.message}</span></div>}
    {warnings.length > 0 && <details className="inference-warnings panel-notice"><summary>{warnings.length} inference warning{warnings.length === 1 ? '' : 's'}</summary><div>{warnings.map((warning, index) => <p key={`${warning.code}-${warning.jsonPath}-${index}`}><strong>{warning.code}</strong>{warning.message}{warning.jsonPath && <code>{warning.jsonPath}</code>}</p>)}</div></details>}
    <footer className="json-footer"><div className="json-status"><span className={`editor-status editor-status-${syntax.kind}`} role="status">{syntax.kind === 'valid' ? <CheckCircle2 size={13}/> : syntax.kind === 'invalid' ? <AlertCircle size={13}/> : <Braces size={13}/>} {checking ? 'Checking…' : syntax.kind === 'invalid' ? 'Invalid JSON' : syntax.message}</span><span className="editor-character-count">{value.length.toLocaleString()} characters</span></div><Button variant="primary" disabled={!value.trim()} onClick={() => generate()}><Play size={14}/> Generate schema</Button></footer>
  </section>
}
