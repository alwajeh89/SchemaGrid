import Editor, { type EditorProps } from '@monaco-editor/react'
import '../lib/monacoRuntime'
export default function LocalMonacoEditor(props:EditorProps){return <Editor {...props}/>}
