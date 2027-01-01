import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { RecordingSupport } from './recording/capabilities'
import type { Capture } from './workspace'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { listen } from '@tauri-apps/api/event'
import { confirm } from '@tauri-apps/plugin-dialog'
import { closeWindow } from './closing'
import { ErrorScreen } from './ErrorScreen'
import { FeedbackDialog } from './FeedbackDialog'
import { watchProblems } from './problems'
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
import { loadStyles } from './styles/store'

installCanvasFilter()
void loadStyles()
watchProblems()
// Outside React, so the window still closes properly after a screen has failed.
if (isTauri()) void listen<number>('app-closing', ({ payload }) => void closeWindow({
  heard: () => invoke('app_leaving', { asked: payload }),
  closeAnyway: () => confirm('Your latest changes could not be saved. Closing now loses them.', {
    title: 'Close without saving?', kind: 'warning', okLabel: 'Close anyway', cancelLabel: 'Keep open',
  }),
  leave: () => invoke('app_leave', { restart: false }),
}))
installSlimScrollbars()
installWindowFit()

function Desktop() {
  const [capture, setCapture] = useState<Capture>()
  useEffect(() => {
    void invoke<Capture>('recording_capabilities').then(setCapture, () => setCapture(undefined))
  }, [])
  return <RecordingSupport.Provider value={capture}><App /></RecordingSupport.Provider>
}

createRoot(document.getElementById('root')!).render(<>
  <ErrorScreen name="MiniVidCut"><Desktop /></ErrorScreen>
  <ErrorScreen name="feedback" hidden><FeedbackDialog /></ErrorScreen>
</>)
