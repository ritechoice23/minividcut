import { createContext, useContext } from 'react'
import type { Capture } from '../workspace'

export const RecordingSupport = createContext<Capture | undefined>(undefined)

export function useCapture() {
  return useContext(RecordingSupport)
}
