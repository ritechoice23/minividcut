// Choosing the folder exports are saved to.
import { isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { message } from './editor-shared'
import { EXPORT_FOLDER_KEY, exportLock, exportStore, setExportFolder } from './export-store'
import { fileDialog } from './session-store'
import { setNotice } from './ui-store'

/** Asks where to save exports and remembers the answer. */
export async function chooseExportFolder() {
  if (fileDialog.current || exportLock.current) return
  if (!isTauri()) {
    setNotice('Open MiniVidCut as a desktop app to choose a folder.')
    return
  }
  fileDialog.current = true
  try {
    const folder = await open({ directory: true, title: 'Choose where to save exports',
      defaultPath: exportStore.getState().exportFolder || undefined })
    if (typeof folder === 'string' && folder) {
      setExportFolder(folder)
      localStorage.setItem(EXPORT_FOLDER_KEY, folder)
      setNotice('')
    }
  } catch (error) {
    setNotice(message(error))
  } finally {
    fileDialog.current = false
  }
}
