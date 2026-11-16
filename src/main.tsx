import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import './styles.css'
import '@xyflow/react/dist/style.css'
import './studio.css'
import './refine.css'
import './premium.css'
import { applyTheme } from './lib/themes'
import { usePreferences } from './stores/usePreferences'

// Preferences apply before React makes the first interface visible.
applyTheme(usePreferences.getState().theme)
usePreferences.subscribe((next,previous)=>{if(next.theme!==previous.theme)applyTheme(next.theme)})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
)
