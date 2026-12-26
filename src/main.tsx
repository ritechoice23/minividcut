import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { RecordingSupport } from './recording/capabilities'
import type { Capture } from './workspace'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import '@fontsource/open-sans/400.css'
import '@fontsource/open-sans/600.css'
import '@fontsource/open-sans/700.css'
import './style.css'
import './ui/ui.css'
import './edits.css'
import './edit-compact.css'
import './edits/chat.css'
import './edits/panels.css'
import './clips/panels.css'
import { installCanvasFilter } from './canvas-filter'
import { installSlimScrollbars } from './slim-scrollbars'
import { installWindowFit } from './window-fit'

installCanvasFilter()
installSlimScrollbars()
installWindowFit()

function Desktop() {
  const [capture, setCapture] = useState<Capture>()
  useEffect(() => {
    void invoke<Capture>('recording_capabilities').then(setCapture, () => setCapture(undefined))
  }, [])
  return <RecordingSupport.Provider value={capture}><App /></RecordingSupport.Provider>
}

createRoot(document.getElementById('root')!).render(<Desktop />)
