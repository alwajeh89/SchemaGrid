import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/editor/browser/services/contribution.js'
import 'monaco-editor/editor/contrib/codelens/browser/codeLensCache.js'
import 'monaco-editor/editor/contrib/inlayHints/browser/inlayHintsController.js'
import 'monaco-editor/editor/common/services/treeViewsDndService.js'
import 'monaco-editor/editor/contrib/suggest/browser/suggestMemory.js'
import 'monaco-editor/platform/actionWidget/browser/actionWidget.js'
import 'monaco-editor/languages/definitions/sql/register.js'
import 'monaco-editor/language/json/monaco.contribution.js'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker'

// Only JSON and SQL are loaded, not Monaco's entire language catalogue.
self.MonacoEnvironment={getWorker:(_moduleId,label)=>label==='json'?new JsonWorker():new EditorWorker()}
loader.config({monaco})
export { monaco }
