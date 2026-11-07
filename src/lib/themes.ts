import type { CSSProperties } from 'react'

export const THEME_IDS = ['graphite-pro', 'midnight-blue', 'light-studio', 'developer-studio'] as const
export type ThemeId = typeof THEME_IDS[number]
export const DEFAULT_THEME: ThemeId = 'graphite-pro'
export interface ThemePalette {
  bg: string; surface: string; elevated: string; raised: string; border: string; text: string; muted: string; faint: string
  accent: string; accentHover: string; accentText: string; selection: string; red: string; amber: string; blue: string; purple: string; edge: string; header: string
}
export const THEMES: Record<ThemeId, { name: string; description: string; dark: boolean; compact: boolean; palette: ThemePalette }> = {
  'graphite-pro': { name: 'Graphite Pro', description: 'Calm charcoal surfaces. A restrained teal accent.', dark: true, compact: false, palette: {
    bg:'#11161c',surface:'#1b232b',elevated:'#202a33',raised:'#293640',border:'#3a4753',text:'#e4edef',muted:'#b1bec7',faint:'#99aab6',accent:'#65cfb9',accentHover:'#7bdbc7',accentText:'#102c28',selection:'#29413d',red:'#f098a6',amber:'#e0c184',blue:'#a3bde0',purple:'#c6ade5',edge:'#91a5b8',header:'#2c3946',
  } },
  'midnight-blue': { name: 'Midnight Blue', description: 'Deep navy, cool blue panels, and sky-blue highlights.', dark: true, compact: false, palette: {
    bg:'#091329',surface:'#101f3a',elevated:'#142642',raised:'#1c3454',border:'#365273',text:'#dcecff',muted:'#afc2de',faint:'#92abc9',accent:'#80b9ff',accentHover:'#9dccff',accentText:'#102339',selection:'#223f60',red:'#ffa4b5',amber:'#f0cc88',blue:'#8ec9ff',purple:'#cab1ff',edge:'#93afd0',header:'#1c365b',
  } },
  'light-studio': { name: 'Light Studio', description: 'A bright modeling studio with crisp blue accents.', dark: false, compact: false, palette: {
    bg:'#f0f3f8',surface:'#ffffff',elevated:'#f8fafc',raised:'#e8eef7',border:'#c4cedd',text:'#1b2943',muted:'#526079',faint:'#606f85',accent:'#3655bd',accentHover:'#29449e',accentText:'#ffffff',selection:'#e4eafb',red:'#b32b46',amber:'#855b0d',blue:'#365b99',purple:'#72519e',edge:'#657a99',header:'#e5ecfa',
  } },
  'developer-studio': { name: 'Developer Studio', description: 'An efficient green-black workspace, tuned for focus.', dark: true, compact: true, palette: {
    bg:'#0b1413',surface:'#101e1a',elevated:'#172b26',raised:'#213a31',border:'#34564a',text:'#e2f4e8',muted:'#aac7b6',faint:'#94b6a4',accent:'#83c69d',accentHover:'#a0dab6',accentText:'#10271c',selection:'#254432',red:'#f29aaa',amber:'#dfc384',blue:'#9bcbbd',purple:'#c6b5df',edge:'#8eaf9e',header:'#1e382d',
  } },
}
export function isThemeId(value: unknown): value is ThemeId { return typeof value === 'string' && THEME_IDS.includes(value as ThemeId) }
export function themeStyle(id: ThemeId): CSSProperties {
  const p = THEMES[id].palette
  return {
    '--background':p.bg,'--foreground':p.text,'--surface':p.surface,'--surface-elevated':p.elevated,'--surface-raised':p.raised,
    '--muted-foreground':p.muted,'--faint':p.faint,'--primary':p.accent,'--primary-hover':p.accentHover,'--primary-foreground':p.accentText,
    '--accent':p.selection,'--accent-foreground':p.accent,'--border':p.border,'--destructive':p.red,'--success':p.accent,'--warning':p.amber,'--info':p.blue,'--provenance':p.purple,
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
