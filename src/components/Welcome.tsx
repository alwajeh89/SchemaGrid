import { ArrowRight, Braces, Network, Palette, TerminalSquare } from 'lucide-react'
import { examples } from '../examples'
import { useAppStore } from '../stores/useAppStore'
import { Button, IconButton } from './ui'
import * as m from 'motion/react-m'
import { useReducedMotion } from 'motion/react'

const STEPS = [['Paste or import JSON', Braces], ['Review the diagram', Network], ['Export SQL', TerminalSquare]] as const

export function Welcome({onAppearance}:{onAppearance():void}) {
  const reduced = useReducedMotion()
  const setStarted = useAppStore(s => s.setStarted); const loadExample = useAppStore(s => s.loadExample)
  const hasProject = useAppStore(s => s.schema.tables.length > 0)
  return <m.main className="welcome" initial={reduced ? false : {opacity:0}} animate={{opacity:1}} transition={{duration:.35}}>
    <nav className="welcome-nav"><Brand /><div className="welcome-nav-tools"><IconButton label="Appearance settings" onClick={onAppearance}><Palette size={17}/></IconButton></div></nav>
    <section className="hero">
      <div className="hero-copy">
        <span className="hero-eyebrow"><span/> THE RELATIONAL DESIGN STUDIO</span>
        <h1>Turn JSON into a database<br/>you can <em>see.</em></h1>
        <p>SchemaGrid infers tables, keys and relationships from your data, draws them as a diagram you can edit, and writes PostgreSQL or MySQL. Everything stays in this browser.</p>
        <div className="hero-actions"><Button variant="primary" onClick={() => setStarted(true)}>{hasProject ? 'Resume project' : 'Start designing'} <ArrowRight size={16}/></Button><Button onClick={() => loadExample('commerce')}>Explore an example</Button></div>
        <ol className="welcome-steps" aria-label="How it works">{STEPS.map(([label, Icon], index) => <li key={label}><span className="welcome-step-number">{index + 1}</span><Icon size={14} aria-hidden="true"/>{label}</li>)}</ol>
      </div>
      <div className="hero-preview brand-showcase" aria-label="SchemaGrid relational design studio"><img className="hero-brand-art" src="/brand/schemagrid-neon.png" width="1536" height="1024" alt="SchemaGrid — connected database tables"/><div className="preview-bottom"><Network size={13}/><span className="brand-showcase-caption">From structured data to a connected schema.</span><span>JSON → ERD → SQL</span></div></div>
    </section>
    <section className="welcome-examples" aria-labelledby="welcome-examples-title"><h2 id="welcome-examples-title">Or open an example</h2><div className="example-grid">
      {examples.map(example => <button key={example.id} onClick={() => loadExample(example.id)} className="example-card"><div><h3>{example.name}</h3><p>{example.description}</p></div><ArrowRight size={16} aria-hidden="true"/></button>)}
    </div></section>
  </m.main>
}

export function Brand({ onHome }: { onHome?: () => void }) {
  const content = <><span className="brand-symbol"><svg viewBox="500 112 540 557" aria-hidden="true"><image href="/brand/schemagrid-neon.png" width="1536" height="1024"/></svg></span><strong>Schema<span>Grid</span></strong></>
  return onHome ? <button type="button" className="brand brand-home" onClick={onHome} aria-label="SchemaGrid — Back to home" title="Back to home">{content}</button> : <div className="brand">{content}</div>
}
