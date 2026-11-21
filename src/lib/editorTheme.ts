import type { OnMount } from '@monaco-editor/react'
import { DEFAULT_THEME, isThemeId, THEMES, THEME_IDS, type ThemeId } from './themes'

export const getSchemaEditorTheme = () => `schema-${isThemeId(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : DEFAULT_THEME}`
export function editorTheme(id: ThemeId) {
  const theme=THEMES[id];const p=theme.palette;const hex=(value:string)=>value.slice(1)
  return {base:theme.dark?'vs-dark' as const:'vs' as const,inherit:true,rules:[
    {token:'comment',foreground:hex(p.faint)},{token:'keyword',foreground:hex(p.blue)},
    {token:'string',foreground:hex(p.muted)},{token:'string.key.json',foreground:hex(p.text)},
    {token:'string.value.json',foreground:hex(p.blue)},{token:'number',foreground:hex(p.amber)},
    // Monaco's default SQL operator color (#778899) fails WCAG AA contrast on these surfaces.
    {token:'operator.sql',foreground:hex(p.muted)},{token:'predefined.sql',foreground:hex(p.muted)},
  ],colors:{
    'editor.background':p.surface,'editor.foreground':p.text,'editorGutter.background':p.surface,
    'editorLineNumber.foreground':p.faint,'editorLineNumber.activeForeground':p.text,
    'editor.selectionBackground':p.selection,'editor.inactiveSelectionBackground':p.raised,
    'editor.lineHighlightBackground':p.elevated,'editorCursor.foreground':p.accent,
    'editorIndentGuide.background1':p.border,'editorIndentGuide.activeBackground1':p.edge,
    'editorBracketHighlight.foreground1':p.muted,'editorBracketHighlight.foreground2':p.blue,
    'editorBracketHighlight.foreground3':p.amber,'editorBracketHighlight.foreground4':p.text,
    'editorBracketHighlight.foreground5':p.muted,'editorBracketHighlight.foreground6':p.blue,
    'editorWidget.background':p.elevated,'editorWidget.border':p.border,'editorWhitespace.foreground':p.border,
    'scrollbarSlider.background':`${p.edge}40`,'scrollbarSlider.hoverBackground':`${p.edge}70`,
  }}
}
const registries=new WeakMap<Parameters<OnMount>[1],{editors:Set<Parameters<OnMount>[0]>;theme:string;sync():void}>()
export const mountSchemaEditor: OnMount = (editor,monaco) => {
  let registry=registries.get(monaco)
  if(!registry){
    for(const id of THEME_IDS)monaco.editor.defineTheme(`schema-${id}`,editorTheme(id))
    const entry={editors:new Set<Parameters<OnMount>[0]>(),theme:'',sync:()=>{const next=getSchemaEditorTheme();if(entry.theme!==next){monaco.editor.setTheme(next);entry.theme=next}}}
    registry=entry;registries.set(monaco,entry)
  }
  if(registry.editors.has(editor))return
  const entry=registry
  if(!entry.editors.size)window.addEventListener('schemagrid:theme',entry.sync)
  entry.editors.add(editor);entry.sync()
  editor.onDidDispose(()=>{entry.editors.delete(editor);if(!entry.editors.size)window.removeEventListener('schemagrid:theme',entry.sync)})
}
