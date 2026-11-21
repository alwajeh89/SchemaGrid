import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import './styles.css'
import '@xyflow/react/dist/style.css'
import './panels.css'
import './canvas.css'
import './home.css'
import './workspace.css'
import { applyTheme } from './lib/themes'
import { usePreferences, watchSystemTheme } from './stores/usePreferences'

// Preferences apply before React makes the first interface visible.
applyTheme(usePreferences.getState().theme)
const unwatchSystem = watchSystemTheme()
const unsubscribeTheme = usePreferences.subscribe((next,previous)=>{if(next.theme!==previous.theme)applyTheme(next.theme)})

if (import.meta.hot) import.meta.hot.dispose(() => { unwatchSystem(); unsubscribeTheme() })

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
)
