import { SchemaEditor as Editor } from '../../components/SchemaEditor'
import { AlertTriangle, Check, CheckCircle2, Clipboard, Download, TerminalSquare } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Button, EmptyState, Select } from '../../components/ui'
import { useAppStore } from '../../stores/useAppStore'
import { downloadText, slugify } from '../../lib/download'
import { getSchemaEditorTheme, mountSchemaEditor } from '../../lib/editorTheme'
import { generateSql } from './generate'

export function SqlPanel() {
  const schema = useAppStore(s => s.schema); const dialect = useAppStore(s => s.dialect); const setDialect = useAppStore(s => s.setDialect); const name = useAppStore(s => s.projectName); const notify = useAppStore(s => s.notify); const [copied, setCopied] = useState(false)
  const result = useMemo(() => generateSql(schema, dialect), [schema, dialect])
  const initialTheme=useRef(getSchemaEditorTheme()).current
  const copy = async () => { try { await navigator.clipboard.writeText(result.sql); setCopied(true); notify('success','SQL copied to clipboard.'); setTimeout(() => setCopied(false), 1500) } catch { notify('error', 'Clipboard access was denied. Download the SQL file instead.') } }
  return <section className="panel sql-panel">
    <header className="panel-header"><div><TerminalSquare size={16}/><strong>Generated SQL</strong><span className="panel-meta"><span className="live-dot"/> Updates live</span></div><div className="panel-actions"><Select aria-label="SQL dialect" value={dialect} onChange={e => setDialect(e.target.value as typeof dialect)}><option value="postgresql">PostgreSQL</option><option value="mysql">MySQL</option></Select><Button disabled={!schema.tables.length} onClick={copy}>{copied ? <Check size={14}/> : <Clipboard size={14}/>} {copied ? 'Copied' : 'Copy'}</Button><Button title="Download SQL" disabled={!schema.tables.length} onClick={() => downloadText(`${slugify(name)}-${dialect}.sql`, result.sql, 'application/sql')}><Download size={14}/> .sql</Button></div></header>
    <div className="sql-editor">{schema.tables.length ? <Editor height="100%" language="sql" value={result.sql} theme={initialTheme} onMount={mountSchemaEditor} loading={<div className="editor-loading" role="status">Loading SQL editor…</div>} options={{ ariaLabel: 'Generated SQL editor', readOnly: true, minimap: { enabled: false }, fontSize: 13, lineHeight: 22, fontFamily: "'JetBrains Mono', Consolas, monospace", automaticLayout: true, scrollBeyondLastLine: false, padding: { top: 14, bottom: 14 } }}/> : <EmptyState icon={<TerminalSquare/>} title="SQL follows your schema" body="Generate a schema or add a table to see PostgreSQL and MySQL output here."/>}</div>
    <footer className="sql-statusbar"><span>{result.warnings.length ? <AlertTriangle size={13}/> : <CheckCircle2 size={13}/>} {schema.tables.length ? result.warnings.length ? 'Generated with warnings' : 'SQL is up to date' : 'Waiting for a schema'}</span><span>{schema.tables.length} tables · {schema.relationships.length} relationships</span></footer>
    {result.warnings.length > 0 && <details className="sql-warnings panel-notice"><summary>{result.warnings.length} SQL warning{result.warnings.length === 1 ? '' : 's'} · review before running</summary><ul>{result.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul></details>}
  </section>
}
