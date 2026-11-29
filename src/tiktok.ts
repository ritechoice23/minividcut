// What the interface knows about connected TikTok accounts. The accounts and
// their sign-ins live in the app (see src-tauri/src/tiktok); this only holds
// the shapes and the plain-language messages, so it stays easy to test.
//
// Videos are sent to the account's TikTok inbox as drafts. The person opens
// TikTok to add a caption and post.

import type { YouTubeChannel } from './youtube'

export type TikTokAccount = {
  id: string
  name: string
  /** A small picture as a data URL. */
  avatar: string | null
}

export type TikTokStatus = {
  /** False when this build has no TikTok credentials, so nothing can be connected. */
  configured: boolean
  accounts: TikTokAccount[]
}

export const EMPTY_TIKTOK: TikTokStatus = { configured: false, accounts: [] }

export function upsertAccount(accounts: readonly TikTokAccount[], account: TikTokAccount): TikTokAccount[] {
  return accounts.some(item => item.id === account.id)
    ? accounts.map(item => item.id === account.id ? account : item) : [...accounts, account]
}

export function removeAccount(accounts: readonly TikTokAccount[], id: string): TikTokAccount[] {
  return accounts.filter(account => account.id !== id)
}

/** An account in the shape the channel picker and avatar already show. */
export function accountAsChannel(account: TikTokAccount): YouTubeChannel {
  return { id: account.id, title: account.name, handle: null, avatar: account.avatar }
}
