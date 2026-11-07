import { Check, Monitor, Palette } from 'lucide-react'
import { THEMES, THEME_IDS, themeStyle } from '../lib/themes'
import { usePreferences } from '../stores/usePreferences'
import { StudioDialog } from './StudioDialog'

export function AppearanceSettings({onClose}:{onClose():void}) {
  const selected=usePreferences(state=>state.theme);const setTheme=usePreferences(state=>state.setTheme);const storageAvailable=usePreferences(state=>state.storageAvailable)
  return <StudioDialog title="Appearance settings" description="Customize your interface. Your project and diagram stay exactly where you left them." onClose={onClose} className="appearance-dialog">
    <div className="appearance-intro"><Palette size={18}/><div><strong>Make this workspace yours</strong><span>Four complete palettes. One familiar workspace.</span></div><span className="badge">Local preference</span></div>
    <div className="theme-cards" role="radiogroup" aria-label="Interface theme">{THEME_IDS.map((id,index)=>{const theme=THEMES[id];const active=id===selected;return <button key={id} className={`theme-card ${active?'selected':''}`} role="radio" aria-checked={active} aria-label={theme.name} tabIndex={active?0:-1} onClick={()=>setTheme(id)} onKeyDown={event=>{if(['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(event.key)){event.preventDefault();const next=THEME_IDS[(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+4)%4];setTheme(next);(event.currentTarget.parentElement?.querySelector(`[aria-label="${THEMES[next].name}"]`) as HTMLElement)?.focus()}}}>
      <div className="theme-mini" style={themeStyle(id)} aria-hidden="true"><div className="theme-mini-bar"><i/><span>SchemaGrid</span><b>Design</b></div><div className="theme-mini-workspace"><div className="theme-mini-source"><span>{'{ JSON }'}</span><i/><i/><i/><i/></div><div className="theme-mini-canvas"><svg viewBox="0 0 160 90"><path d="M58 32H78V64H106"/></svg><div className="theme-mini-node"><strong>customers</strong><span>PK id</span><span>email</span></div><div className="theme-mini-node second"><strong>orders</strong><span>FK customer_id</span><span>total</span></div></div></div><div className="theme-mini-sql">CREATE TABLE orders (…)</div></div>
      <span className="theme-card-title">{theme.name}{active&&<span className="theme-selected"><Check size={13}/> Selected</span>}</span><span className="theme-description">{theme.description}</span><span className="theme-swatches" aria-hidden="true">{[theme.palette.bg,theme.palette.surface,theme.palette.header,theme.palette.accent].map(color=><i key={color} style={{background:color}}/>)}</span>
    </button>})}</div>
    <footer className="appearance-footer"><Monitor size={15}/><span>{storageAvailable?'Appearance is saved in this browser, separately from projects.':'Browser storage is unavailable. This appearance will last for the current session only.'}</span></footer>
  </StudioDialog>
}
