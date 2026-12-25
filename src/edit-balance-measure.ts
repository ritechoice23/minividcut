import { invoke } from '@tauri-apps/api/core'
import { balanceOf, voicesAndMusic, type Balance, type MixReport } from './edit-balance.ts'
import type { EditDocument } from './edit-doc.ts'

/** Mixes the voices and the music apart, as an export would, and compares them. */
export async function measureBalance(doc: EditDocument): Promise<Balance> {
  return balanceOf(doc, await invoke<MixReport>('edit_mix_report', voicesAndMusic(doc)))
}
