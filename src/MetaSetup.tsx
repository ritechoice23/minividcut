import { confirm } from '@tauri-apps/plugin-dialog'
import { LoaderCircle, LogIn, Plus } from 'lucide-react'
import { ChannelAvatar } from './ChannelAvatar'
import { accountAsChannel } from './meta'
import type { MetaAccount } from './meta'
import { useMeta } from './useMeta'

const LINKS: [string, string][] = [
  ['https://www.facebook.com/legal/terms', 'Facebook Terms of Service'],
  ['https://privacycenter.instagram.com/policy', 'Instagram Privacy Policy'],
  ['https://www.facebook.com/settings?tab=business_tools', 'Remove MiniVidCut’s access in your Facebook settings'],
]

const KIND_LABEL = { facebook: 'Facebook Page', instagram: 'Instagram' } as const

/**
 * Connects Facebook Pages and the Instagram accounts linked to them. One sign-in
 * through Facebook in the browser covers both, so MiniVidCut never sees a
 * password, and the Pages’ sign-ins stay in the system credential store (Windows Credential Manager, macOS Keychain or Linux keyring) on this PC.
 */
export function MetaSetup({ visible = true }: { visible?: boolean }) {
  const meta = useMeta(visible)
  const { accounts, configured, loaded, busy, error } = meta
  const connecting = busy === 'connect'

  async function remove(account: MetaAccount) {
    const agreed = await confirm(
      `Disconnect ${account.name}? MiniVidCut forgets this account on this PC. Reels already published stay where they are.`,
      { title: 'Disconnect account?', okLabel: 'Disconnect' },
    )
    if (agreed) await meta.disconnect(account.id)
  }

  return <div className="yt-setup">
    <div className="yt-list" aria-label="Connected Facebook and Instagram accounts">
      {accounts.map(account => <div className="yt-row" key={account.id}>
        <ChannelAvatar channel={accountAsChannel(account)} />
        <div className="settings-row-text">
          <b>{account.name}</b>
          <small>{KIND_LABEL[account.kind]}{account.handle ? ` · ${account.handle}` : ''}</small>
        </div>
        {busy === account.id
          ? <LoaderCircle size={16} className="spin" aria-label="Disconnecting" />
          : <button className="button ghost small" disabled={busy !== null} aria-label={`Disconnect ${account.name}`}
            onClick={() => void remove(account)}>Disconnect</button>}
      </div>)}
      {loaded && !accounts.length && configured && !connecting && <p className="yt-empty">No account connected yet.</p>}
    </div>
    {loaded && !configured && <p className="yt-problem" role="status">Facebook and Instagram publishing isn’t set up in this build of MiniVidCut.</p>}
    {error && <p className="yt-problem" role="alert">{error}</p>}
    {connecting && <p className="yt-empty" role="status">Finish signing in in your browser…</p>}
    <div className="yt-actions">
      {connecting
        ? <button className="button outline small" onClick={meta.cancelConnect}>Cancel</button>
        : <button className="button primary small" disabled={!configured || busy !== null} onClick={() => void meta.connect()}>
          {accounts.length ? <Plus size={13} /> : <LogIn size={13} />} {accounts.length ? 'Connect more Pages' : 'Connect Facebook'}</button>}
    </div>
    <p className="yt-note">
      Clips are published as Reels straight away, with the title and description as the caption. Choose the Pages to use when Facebook asks.
      An Instagram account shows up here too when it is a Business or Creator account linked to one of those Pages.
      Your videos go straight from this PC to Facebook and Instagram, and MiniVidCut never sees your password.
    </p>
    <ul className="yt-links">{LINKS.map(([href, name]) => <li key={href}>
      <a className="source-arrow-link" href={href} target="_blank" rel="noopener noreferrer" title="Open Source" aria-label={`Open: ${name}`}>↗</a> <strong>{name}</strong>
    </li>)}</ul>
  </div>
}
