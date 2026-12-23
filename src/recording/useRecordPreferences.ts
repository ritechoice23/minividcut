import { useCallback, useEffect, useState } from 'react'
import { readPreferences, type Preferences } from './studio'

const PREFERENCES_KEY = 'minividcut-recording-v1'

/** Settings kept between visits: the output, the layouts chosen, and what was set for each device. */
export function useRecordPreferences() {
  const [preferences, setPreferences] = useState(() => readPreferences(localStorage.getItem(PREFERENCES_KEY)))
  const remember = useCallback((change: Partial<Preferences>) => setPreferences(current => ({ ...current, ...change })), [])
  useEffect(() => { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences)) }, [preferences])
  return { preferences, remember }
}
