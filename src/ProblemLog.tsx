import { useState } from 'react'
import { copyProblems } from './problems'

/** Settings → About: hands over what the app noted about its own failures. */
export function ProblemLog() {
  const [notice, setNotice] = useState('')
  return <div className="settings-row">
    <div className="settings-row-text"><b>Problem details</b>
      <small role="status">{notice || 'Your version, your system and the latest errors, for a bug report. They are kept on this computer and never sent.'}</small></div>
    <button className="button outline small" onClick={() => void copyProblems().then(
      () => setNotice('Copied. The details can include file names, so read them before you share them.'),
      () => setNotice('Could not copy the details.'),
    )}>Copy details</button>
  </div>
}
