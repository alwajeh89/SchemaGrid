import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // QA reports/build artifacts are not application inputs. Watching them can
  // invalidate worker modules and reload a different browser test mid-gesture.
  server: { watch: { ignored: ['**/docs/**', '**/test-results/**', '**/qa-results/**', '**/dist/**', '**/*.tsbuildinfo'] } },
  // Resolve lazy UI/editor dependencies at startup; late discovery reloads active workspaces in dev.
  optimizeDeps: { include: ['cmdk','motion/react','motion/react-m','@radix-ui/react-dialog','@monaco-editor/react','monaco-editor/editor/editor.api.js','monaco-editor/languages/definitions/sql/register.js','monaco-editor/language/json/monaco.contribution.js'] },
})
