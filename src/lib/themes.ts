import type { CSSProperties } from 'react'

export const THEME_IDS = ['graphite-pro', 'midnight-blue', 'light-studio', 'developer-studio'] as const
export type ThemeId = typeof THEME_IDS[number]
export const DEFAULT_THEME: ThemeId = 'graphite-pro'
export interface ThemePalette {
  bg: string; surface: string; elevated: string; raised: string; border: string; text: string; muted: string; faint: string
  accent: string; accentHover: string; accentText: string; selection: string; red: string; amber: string; blue: string; purple: string; edge: string; header: string
}
export const THEMES: Record<ThemeId, { name: string; description: string; dark: boolean; compact: boolean; palette: ThemePalette }> = {
  'graphite-pro': { name: 'Graphite Pro', description: 'Obsidian surfaces, luminous cyan, and precision teal details.', dark: true, compact: false, palette: {
    bg:'#080f18',surface:'#101c29',elevated:'#162433',raised:'#1e3244',border:'#30465a',text:'#edf6fb',muted:'#adc2d1',faint:'#91a8bb',accent:'#36d9dc',accentHover:'#71ece6',accentText:'#05272d',selection:'#153b47',red:'#ff9590',amber:'#f1c572',blue:'#87c9f2',purple:'#7adbc6',edge:'#8eacbf',header:'#173244',
  } },
  'midnight-blue': { name: 'Midnight Blue', description: 'Deep navy, cool blue panels, and sky-blue highlights.', dark: true, compact: false, palette: {
    bg:'#071322',surface:'#102239',elevated:'#142d46',raised:'#1c3d56',border:'#385972',text:'#edf6ff',muted:'#b7cde0',faint:'#9bb8ce',accent:'#61d5ff',accentHover:'#a0e8ff',accentText:'#072939',selection:'#173e58',red:'#ffa89a',amber:'#f0cc88',blue:'#8ed9ff',purple:'#87dbce',edge:'#a1bed4',header:'#193e57',
  } },
  'light-studio': { name: 'Light Studio', description: 'A bright modeling studio with crisp blue accents.', dark: false, compact: false, palette: {
    bg:'#edf3f6',surface:'#ffffff',elevated:'#f4f8fa',raised:'#e3eef3',border:'#b4cbd5',text:'#142d3c',muted:'#435f70',faint:'#526f7f',accent:'#006a75',accentHover:'#005965',accentText:'#ffffff',selection:'#dff3f3',red:'#b73329',amber:'#855b0d',blue:'#126d9b',purple:'#197661',edge:'#56788f',header:'#dfedf3',
  } },
  'developer-studio': { name: 'Developer Studio', description: 'An efficient green-black workspace, tuned for focus.', dark: true, compact: true, palette: {
    bg:'#081714',surface:'#10251f',elevated:'#173329',raised:'#214637',border:'#3b6252',text:'#e7f8ed',muted:'#b2d2bf',faint:'#9abfaa',accent:'#6ee3b8',accentHover:'#a0f0ce',accentText:'#092d23',selection:'#204b3c',red:'#f9a895',amber:'#e6ca89',blue:'#9bded1',purple:'#b7d4a5',edge:'#9bbfaf',header:'#1c3f32',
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
