import { ArrowRight, Braces, KeyRound, Network, Palette, TerminalSquare } from 'lucide-react'
import { examples } from '../examples'
import { useAppStore } from '../stores/useAppStore'
import { Button, IconButton } from './ui'

const STEPS = [['Paste or import JSON', Braces], ['Review the diagram', Network], ['Export SQL', TerminalSquare]] as const

export function Welcome({onAppearance}:{onAppearance():void}) {
  const setStarted = useAppStore(s => s.setStarted); const loadExample = useAppStore(s => s.loadExample)
  const hasProject = useAppStore(s => s.schema.tables.length > 0)
  return <main className="welcome">
    <nav className="welcome-nav"><Brand /><div className="welcome-nav-tools"><IconButton label="Appearance settings" onClick={onAppearance}><Palette size={17}/></IconButton></div></nav>
    <section className="hero">
      <div className="hero-copy">
        <h1>Turn JSON into a database<br/>you can <em>see.</em></h1>
        <p>SchemaGrid infers tables, keys and relationships from your data, draws them as a diagram you can edit, and writes PostgreSQL or MySQL. Everything stays in this browser.</p>
        <div className="hero-actions"><Button variant="primary" onClick={() => setStarted(true)}>{hasProject ? 'Resume project' : 'Start designing'} <ArrowRight size={16}/></Button><Button onClick={() => loadExample('commerce')}>Explore an example</Button></div>
        <ol className="welcome-steps" aria-label="How it works">{STEPS.map(([label, Icon], index) => <li key={label}><span className="welcome-step-number">{index + 1}</span><Icon size={14} aria-hidden="true"/>{label}</li>)}</ol>
      </div>
      <div className="hero-preview" aria-label="Relational modeling preview"><div className="preview-canvas"><svg viewBox="0 0 520 330" aria-hidden="true"><path d="M190 97H225V212H272 M190 125H209V266H272"/></svg><div className="preview-table preview-customers"><strong>customers <span>3 fields</span></strong><p><KeyRound size={12}/> id <code>bigint</code></p><p>name <code>string</code></p><p>email <code>string</code></p></div><div className="preview-table preview-orders"><strong>orders <span>4 fields</span></strong><p><KeyRound size={12}/> id <code>bigint</code></p><p>customer_id <code>bigint</code></p><p>status <code>string</code></p><p>total <code>decimal</code></p></div><span className="preview-notation">N : 1</span></div><div className="preview-bottom"><TerminalSquare size={13}/><code>CREATE TABLE orders (…)</code><span>PostgreSQL</span></div></div>
    </section>
    <section className="welcome-examples" aria-labelledby="welcome-examples-title"><h2 id="welcome-examples-title">Or open an example</h2><div className="example-grid">
      {examples.map(example => <button key={example.id} onClick={() => loadExample(example.id)} className="example-card"><div><h3>{example.name}</h3><p>{example.description}</p></div><ArrowRight size={16} aria-hidden="true"/></button>)}
    </div></section>
  </main>
}

export function Brand({ onHome }: { onHome?: () => void }) {
  const content = <><span className="brand-mark"><i/><i/><i/></span><strong>Schema<span>Grid</span></strong></>
  return onHome ? <button type="button" className="brand brand-home" onClick={onHome} aria-label="SchemaGrid — Back to home" title="Back to home">{content}</button> : <div className="brand">{content}</div>
}
