// What the interface knows about connected Facebook Pages and Instagram accounts.
// They come from one Facebook sign-in, and the accounts and their sign-ins live in
// the app (see src-tauri/src/meta); this only holds the shapes, so it stays easy to test.
//
// Clips are published as Reels straight away, with the title and description as the caption.

import type { YouTubeChannel } from './youtube'

export type MetaAccount = {
  id: string
  name: string
  kind: 'facebook' | 'instagram'
  /** The Facebook Page that publishes for this account: its own id for a Page. */
  pageId: string
  /** "@name" for an Instagram account. */
  handle: string | null
  /** A small picture as a data URL. */
  avatar: string | null
}

export type MetaStatus = {
  /** False when this build has no Meta app credentials, so nothing can be connected. */
  configured: boolean
  accounts: MetaAccount[]
}

export const EMPTY_META: MetaStatus = { configured: false, accounts: [] }

/** Adds accounts, or replaces the ones that were connected already. */
export function upsertAccounts(accounts: readonly MetaAccount[], incoming: readonly MetaAccount[]): MetaAccount[] {
  const merged = accounts.map(account => incoming.find(item => item.id === account.id) ?? account)
  return [...merged, ...incoming.filter(item => !accounts.some(account => account.id === item.id))]
}

export function removeAccount(accounts: readonly MetaAccount[], id: string): MetaAccount[] {
  return accounts.filter(account => account.id !== id)
}

/** An account in the shape the channel picker and avatar already show. */
export function accountAsChannel(account: MetaAccount): YouTubeChannel {
  return { id: account.id, title: account.name, handle: account.handle, avatar: account.avatar }
}
