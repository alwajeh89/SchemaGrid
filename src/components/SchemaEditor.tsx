import { lazy, Suspense } from 'react'
import type { EditorProps } from '@monaco-editor/react'
const LocalMonacoEditor=lazy(()=>import('./LocalMonacoEditor'))
export function SchemaEditor(props:EditorProps){return <Suspense fallback={props.loading}><LocalMonacoEditor {...props}/></Suspense>}
