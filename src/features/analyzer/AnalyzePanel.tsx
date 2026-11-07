import { ArrowUpRight, CheckCircle2, Info, ShieldAlert, Table2, WandSparkles } from 'lucide-react'
import { useMemo } from 'react'
import { Badge, Button, EmptyState } from '../../components/ui'
import { useAppStore } from '../../stores/useAppStore'
import { analyzeSchema, applyAutoFix } from './analyze'
import { PagedList } from '../../components/PagedList'

export function AnalyzePanel() {
  const schema = useAppStore(s => s.schema); const replace = useAppStore(s => s.replaceSchema); const notify = useAppStore(s => s.notify); const selectTable = useAppStore(s => s.selectTable); const setActiveTab = useAppStore(s => s.setActiveTab); const issues = useMemo(() => analyzeSchema(schema), [schema])
  const count = (severity: string) => issues.filter(i => i.severity === severity).length
  return <section className="analyze-panel panel"><header className="panel-header"><div><ShieldAlert size={16}/><strong>Design analyzer</strong><span className="panel-meta">Integrity & design</span></div><Badge>{schema.tables.length} tables reviewed</Badge></header>
    <div className="analysis-metrics" aria-label="Analysis summary"><div><span>Total issues</span><strong>{issues.length}</strong><small>Across the current model</small></div><div className="metric-critical"><span>Critical</span><strong>{count('critical')}</strong><small>Structural integrity</small></div><div className="metric-warning"><span>Warnings</span><strong>{count('warning')}</strong><small>Review recommended</small></div><div className="metric-information"><span>Suggestions</span><strong>{count('information')}</strong><small>Optional improvements</small></div></div>
    {!schema.tables.length ? <EmptyState icon={<Table2/>} title="Start with a schema" body="Generate a schema from JSON to check its keys, relationships, constraints, and design."/> : issues.length === 0 ? <EmptyState icon={<CheckCircle2/>} title="No structural issues found" body="The current schema passes all deterministic integrity and design checks."/> : <div className="issue-list"><PagedList items={issues} label="analysis results" searchText={issue=>`${issue.title} ${issue.code} ${issue.explanation}`} renderItem={issue => {
      const table = schema.tables.find(table => table.id === issue.tableId)
      const column = table?.columns.find(column => column.id === issue.columnId)
      return <article className={`issue issue-${issue.severity}`} key={issue.id}><div className="issue-icon">{issue.severity === 'information' ? <Info/> : <ShieldAlert/>}</div><div className="issue-content"><div className="issue-title"><Badge tone={issue.severity === 'critical' ? 'red' : issue.severity === 'warning' ? 'amber' : 'blue'}>{issue.severity === 'information' ? 'suggestion' : issue.severity}</Badge><code>{issue.code}</code></div><h3>{issue.title}</h3>{table && <div className="issue-entity"><Table2 size={12}/><code>{table.name}{column ? `.${column.name}` : ''}</code></div>}<p>{issue.explanation}</p><div className="solution"><strong>Recommended fix</strong><span>{issue.recommendation}</span></div><div className="issue-actions">{table && <Button variant="ghost" onClick={() => { selectTable(table.id); setActiveTab('design') }}>Inspect entity <ArrowUpRight size={13}/></Button>}{issue.autoFix && <Button onClick={() => { if (confirm(`Preview: ${issue.recommendation}\n\nApply this safe fix? You can undo it.`)) { replace(applyAutoFix(schema, issue)); notify('success', 'Safe fix applied. Undo is available.') } }}><WandSparkles size={14}/> Preview & fix</Button>}</div></div></article>
    }}/></div>}
  </section>
}
