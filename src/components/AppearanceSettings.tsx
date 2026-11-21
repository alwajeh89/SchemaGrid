import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { THEMES, THEME_IDS, themeStyle } from '../lib/themes'
import { usePreferences } from '../stores/usePreferences'
import { StudioDialog } from './StudioDialog'

export function AppearanceSettings({onClose}:{onClose():void}) {
  const {theme:selected,followSystem,setTheme,storageAvailable} = usePreferences()
  return <StudioDialog title="Appearance settings" description="Choose an appearance for this browser." onClose={onClose} className="appearance-dialog">
    <div className="appearance-intro">
      <Monitor size={18}/><div><strong>Use system appearance</strong><span>Follow this device’s light or dark setting.</span></div>
      <button type="button" className="system-switch" role="switch" aria-label="Use system appearance" aria-checked={followSystem} onClick={()=>setTheme(followSystem ? selected : 'system')}><span/></button>
    </div>
    <div className="theme-cards" role="radiogroup" aria-label="Interface theme">
      {THEME_IDS.map((id,index)=>{
        const theme = THEMES[id], active = id === selected
        return <button key={id} className={`theme-card ${active?'selected':''}`} role="radio" aria-checked={active} aria-label={theme.name} tabIndex={active?0:-1} onClick={()=>setTheme(id)} onKeyDown={event=>{
          if (!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(event.key)) return
          event.preventDefault()
          const count = THEME_IDS.length
          const next = THEME_IDS[(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+count)%count]
          setTheme(next)
          event.currentTarget.parentElement?.querySelector<HTMLElement>(`[aria-label="${THEMES[next].name}"]`)?.focus()
        }}>
          <div className="theme-mini" style={themeStyle(id)} aria-hidden="true">
            <div className="theme-mini-bar">{theme.dark?<Moon size={10}/>:<Sun size={10}/>}<span>SchemaGrid</span></div>
            <div className="theme-mini-workspace"><div className="theme-mini-source"><span>{'{ JSON }'}</span><i/><i/><i/></div><div className="theme-mini-canvas"><svg viewBox="0 0 160 90"><path d="M58 32H78V64H106"/></svg><div className="theme-mini-node"><strong>customers</strong><span>PK id</span><span>email</span></div><div className="theme-mini-node second"><strong>orders</strong><span>FK customer_id</span><span>total</span></div></div></div>
          </div>
          <span className="theme-card-title">{theme.name}{active&&<Check size={14} aria-hidden="true"/>}</span><span className="theme-description">{theme.description}</span>
        </button>
      })}
    </div>
    {!storageAvailable&&<footer className="appearance-footer" role="status">Browser storage is unavailable. This appearance applies to this session.</footer>}
  </StudioDialog>
}
