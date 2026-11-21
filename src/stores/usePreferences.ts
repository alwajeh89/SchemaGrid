import { create } from 'zustand'
import { DEFAULT_THEME, isThemeId, type ThemeId } from '../lib/themes'

export const PREFERENCES_KEY = 'schemagrid-preferences'
export interface Panels { sourceWidth: number; inspectorWidth: number; sqlHeight: number; showSource: boolean; showInspector: boolean; showSql: boolean }
export interface Preferences { version: 1; theme: ThemeId; followSystem: boolean; panels: Panels }
export const DEFAULT_PANELS: Panels = {sourceWidth:328,inspectorWidth:304,sqlHeight:200,showSource:true,showInspector:true,showSql:false}
export const PANEL_LIMITS = {sourceWidth:[240,460],inspectorWidth:[260,460],sqlHeight:[140,500]} as const
export function clampPanel(key: keyof typeof PANEL_LIMITS, value: number) {
  const [min,max]=PANEL_LIMITS[key]
  return Math.max(min,Math.min(max,value))
}
const lightScheme = '(prefers-color-scheme: light)'
const systemTheme = (): ThemeId => typeof window !== 'undefined' && window.matchMedia?.(lightScheme).matches ? 'light-studio' : DEFAULT_THEME

export function readPreferences(storage?: Pick<Storage,'getItem'>): Preferences {
  const fallback: Preferences = {version:1,theme:systemTheme(),followSystem:true,panels:{...DEFAULT_PANELS}}
  try {
    storage ??= localStorage
    const raw = storage.getItem(PREFERENCES_KEY) ?? storage.getItem('schemasketch-preferences')
    if (!raw) {
      const legacy = storage.getItem('schemagrid-theme') ?? storage.getItem('schemasketch-theme')
      const theme = legacy === 'light' ? 'light-studio' : legacy === 'dark' ? DEFAULT_THEME : legacy
      return isThemeId(theme) ? {...fallback,theme,followSystem:false} : fallback
    }
    const value = JSON.parse(raw)
    if (!value || value.version !== 1) return fallback
    const panels = {...DEFAULT_PANELS}
    for(const key of Object.keys(PANEL_LIMITS) as Array<keyof typeof PANEL_LIMITS>) if(typeof value.panels?.[key]==='number'&&Number.isFinite(value.panels[key]))panels[key]=clampPanel(key,value.panels[key])
    for(const key of ['showSource','showInspector','showSql'] as const) if(typeof value.panels?.[key]==='boolean')panels[key]=value.panels[key]
    return isThemeId(value.theme) ? {version:1,theme:value.theme,followSystem:false,panels} : {...fallback,panels}
  } catch { return fallback }
}
function persist(value: Preferences) {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({version:1,theme:value.followSystem ? 'system' : value.theme,panels:value.panels}))
    return true
  } catch { return false }
}
export const usePreferences=create<Preferences & {storageAvailable:boolean;setTheme(choice:ThemeId|'system'):void;setPanels(update:Partial<Panels>):void}>((set,get)=>({
  ...readPreferences(), storageAvailable:true,
  setTheme:choice=>{
    if (choice !== 'system' && !isThemeId(choice)) return
    const followSystem = choice === 'system'
    const theme = choice === 'system' ? systemTheme() : choice
    if (get().theme === theme && get().followSystem === followSystem) return
    const value = {version:1 as const, theme, followSystem, panels:get().panels}
    set({...value,storageAvailable:persist(value)})
  },
  setPanels:update=>{
    const panels={...get().panels,...update}
    for(const key of Object.keys(PANEL_LIMITS) as Array<keyof typeof PANEL_LIMITS>)panels[key]=Number.isFinite(panels[key])?clampPanel(key,panels[key]):DEFAULT_PANELS[key]
    const state = get()
    set({panels,storageAvailable:persist({...state,panels})})
  },
}))
export function watchSystemTheme() {
  const query = window.matchMedia(lightScheme)
  const sync = () => { if (usePreferences.getState().followSystem) usePreferences.setState({theme:systemTheme()}) }
  query.addEventListener('change',sync)
  sync()
  return () => query.removeEventListener('change',sync)
}
