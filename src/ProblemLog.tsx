import { useState } from 'react'
import { copyProblems, reportProblems } from './problems'

/** Settings → About: hands over what the app noted about its own failures. */
export function ProblemLog() {
  const [notice, setNotice] = useState('')
  return <div className="settings-row">
    <div className="settings-row-text"><b>Problem details</b>
      <small role="status">{notice || 'Your version, your system and the latest errors, for a bug report. They stay on this computer unless you send them.'}</small></div>
    <button className="button outline small" onClick={() => void reportProblems('MiniVidCut ran into a problem').catch(
      () => setNotice('Could not read the details.'),
    )}>Send a report</button>
    <button className="button ghost small" onClick={() => void copyProblems().then(
      () => setNotice('Copied. The details can include file names, so read them before you share them.'),
      () => setNotice('Could not copy the details.'),
    )}>Copy details</button>
  </div>
}
