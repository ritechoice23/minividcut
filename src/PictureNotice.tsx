import { Eye } from 'lucide-react'
import type { Preferences } from './preferences'

/** Says once that the assistant gets pictures of the edit. None is sent before this was on screen. */
export function PictureNotice({ preferences, onPreferences }: { preferences: Preferences; onPreferences: (preferences: Preferences) => void }) {
  return <div className="picture-notice" role="status">
    <Eye size={14} aria-hidden="true" />
    <p><b>The AI can see your edit.</b> It gets small still pictures when it needs to look. Your video files stay on this computer. You can change this any time in Settings → AI.</p>
    <div>
      <button type="button" className="button outline small" onClick={() => onPreferences({ ...preferences, aiFramesTold: true })}>OK</button>
      <button type="button" className="text-button" onClick={() => onPreferences({ ...preferences, aiFrames: { claude: false, codex: false, opencode: false }, aiFramesTold: true })}>Turn off</button>
    </div>
  </div>
}
