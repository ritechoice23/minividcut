import { invoke } from '@tauri-apps/api/core'
import { editDuration, type EditDocument } from './edit-doc.ts'
import { MASTER, type MasterReport } from './edit-master.ts'
import { compileMix } from './edit-render.ts'

const asked = (doc: EditDocument) => ({ sounds: compileMix(doc), length: editDuration(doc), master: doc.master ?? MASTER })
/** Finishes the sound as an export would, and measures it on each kind of device. */
export const measureMaster = (doc: EditDocument) => invoke<MasterReport>('edit_master_report', asked(doc))
/** How far the export turns the finished mix up, in dB; nothing when it is silent. */
export const measureGain = (doc: EditDocument) => invoke<number | null>('edit_master_gain', asked(doc))
/** How loud the voice in a file is, measured over the same part as in the export. */
export const voiceLoudness = async (path: string) => await invoke<number | null>('edit_loudness', { path, start: 0, seconds: 600 }) ?? -17

/** Calls off a finished sound that is being made. */
export const stopMaster = () => void invoke('edit_master_stop').catch(() => {})

export type Device = 'speakers' | 'phone' | 'mono'
/** Ten seconds of the finished sound, as a device plays it. */
export const hearMaster = (doc: EditDocument, at: number, device: Device) =>
  invoke<ArrayBuffer>('edit_master_hear', { ...asked(doc), at: Math.max(0, Math.min(at, editDuration(doc) - 1)), device })
