import type { CSSProperties } from 'react'

export const THEME_IDS = ['graphite-pro', 'midnight-blue', 'light-studio', 'developer-studio'] as const
export type ThemeId = typeof THEME_IDS[number]
export const DEFAULT_THEME: ThemeId = 'graphite-pro'
export interface ThemePalette {
  bg: string; surface: string; elevated: string; raised: string; border: string; text: string; muted: string; faint: string
  accent: string; accentHover: string; accentText: string; selection: string; red: string; amber: string; blue: string; provenance: string; edge: string; header: string
}
const graphite: ThemePalette = {
  bg:'#09090b', surface:'#141416', elevated:'#1b1b1f', raised:'#222226', border:'#303033',
  text:'#fafafa', muted:'#b2b2ba', faint:'#96969f', accent:'#22d3ee', accentHover:'#78e5f5',
  accentText:'#062329', selection:'#163238', red:'#ff9a9e', amber:'#edc985', blue:'#add3da',
  provenance:'#b9b9bc', edge:'#929299', header:'#202023',
}
export const THEMES: Record<ThemeId, { name: string; description: string; dark: boolean; compact: boolean; palette: ThemePalette }> = {
  'graphite-pro': { name:'Graphite Pro', description:'Graphite surfaces and crisp type.',dark:true,compact:false,palette:graphite },
  'midnight-blue': { name:'Midnight Blue', description:'Cool charcoal with a blue undertone.',dark:true,compact:false,palette:{
    ...graphite,bg:'#090d10',surface:'#13191d',elevated:'#1a2126',raised:'#232d32',border:'#354048',
    text:'#f4f8fa',muted:'#b3c0c6',faint:'#93a4ac',selection:'#153039',edge:'#91a7b1',header:'#1e282e',
  }},
  'light-studio': { name:'Light Studio', description:'White surfaces with soft gray dividers.',dark:false,compact:false,palette:{
    bg:'#fafafa',surface:'#ffffff',elevated:'#f5f5f5',raised:'#ebebed',border:'#d6d6d9',text:'#18181b',
    muted:'#52525b',faint:'#62626a',accent:'#006a79',accentHover:'#00545f',accentText:'#ffffff',
    selection:'#dcf2f5',red:'#aa3039',amber:'#805712',blue:'#3b626b',provenance:'#56565b',edge:'#74747c',header:'#f4f4f5',
  }},
  'developer-studio': { name:'Developer Studio', description:'Compact controls on carbon black.',dark:true,compact:true,palette:{
    ...graphite,bg:'#060707',surface:'#0f1111',elevated:'#181b1b',raised:'#222626',border:'#394242',
    muted:'#b5bebe',faint:'#95a1a1',edge:'#9ba6a6',header:'#1a201f',
  }},
}
export function isThemeId(value: unknown): value is ThemeId { return typeof value === 'string' && THEME_IDS.includes(value as ThemeId) }
export function themeStyle(id: ThemeId): CSSProperties {
  const p = THEMES[id].palette
  return {
    '--background':p.bg,'--foreground':p.text,'--surface':p.surface,'--surface-elevated':p.elevated,'--surface-raised':p.raised,
    '--muted-foreground':p.muted,'--faint':p.faint,'--primary':p.accent,'--primary-hover':p.accentHover,'--primary-foreground':p.accentText,
    '--accent':p.selection,'--accent-foreground':p.accent,'--border':p.border,'--destructive':p.red,'--success':p.accent,'--warning':p.amber,'--info':p.blue,'--provenance':p.provenance,
    '--erd-background':p.bg,'--erd-grid':p.border,'--erd-node-background':p.surface,'--erd-node-header':p.header,'--erd-node-border':p.border,'--erd-edge':p.edge,'--erd-edge-selected':p.accent,
    '--editor-background':p.surface,'--editor-foreground':p.text,'--ring':p.accent,'--input':p.elevated,
    '--panel-header-height':THEMES[id].compact?'42px':'48px','--panel-padding':THEMES[id].compact?'12px':'16px','--control-height':THEMES[id].compact?'32px':'34px',
  } as CSSProperties
}
export function applyTheme(id: ThemeId) {
  const root = document.documentElement
  root.dataset.theme = id
  root.style.colorScheme = THEMES[id].dark ? 'dark' : 'light'
  root.classList.toggle('dark', THEMES[id].dark)
  for(const [key,value] of Object.entries(themeStyle(id))) root.style.setProperty(key,String(value))
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',THEMES[id].palette.bg)
  window.dispatchEvent(new CustomEvent('schemagrid:theme',{detail:id}))
}
