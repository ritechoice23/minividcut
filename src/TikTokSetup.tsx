import { confirm } from '@tauri-apps/plugin-dialog'
import { LoaderCircle, LogIn, Plus } from 'lucide-react'
import { ChannelAvatar } from './ChannelAvatar'
import { accountAsChannel } from './tiktok'
import type { TikTokAccount } from './tiktok'
import { useTikTok } from './useTikTok'

const LINKS: [string, string][] = [
  ['https://www.tiktok.com/legal/page/row/terms-of-service/en', 'TikTok Terms of Service'],
  ['https://www.tiktok.com/legal/page/row/privacy-policy/en', 'TikTok Privacy Policy'],
  ['https://www.tiktok.com/setting', 'Remove MiniVidCut’s access in your TikTok settings'],
]

/**
 * Connects TikTok accounts. Each account signs in through TikTok in the
 * browser, so MiniVidCut never sees a password, and its sign-in stays in
 * the system credential store on this computer.
 */
export function TikTokSetup({ visible = true }: { visible?: boolean }) {
  const tiktok = useTikTok(visible)
  const { accounts, configured, loaded, busy, error } = tiktok
  const connecting = busy === 'connect'

  async function remove(account: TikTokAccount) {
    const agreed = await confirm(
      `Disconnect ${account.name}? MiniVidCut forgets this account on this PC. Videos already in your TikTok drafts stay where they are.`,
      { title: 'Disconnect account?', okLabel: 'Disconnect' },
    )
    if (agreed) await tiktok.disconnect(account.id)
  }

  return <div className="yt-setup">
    <div className="yt-list" aria-label="Connected TikTok accounts">
      {accounts.map(account => <div className="yt-row" key={account.id}>
        <ChannelAvatar channel={accountAsChannel(account)} />
        <div className="settings-row-text">
          <b>{account.name}</b>
          <small>Connected</small>
        </div>
        {busy === account.id
          ? <LoaderCircle size={16} className="spin" aria-label="Disconnecting" />
          : <button className="button ghost small" disabled={busy !== null} aria-label={`Disconnect ${account.name}`}
            onClick={() => void remove(account)}>Disconnect</button>}
      </div>)}
      {loaded && !accounts.length && configured && !connecting && <p className="yt-empty">No account connected yet.</p>}
    </div>
    {loaded && !configured && <p className="yt-problem" role="status">TikTok publishing isn’t set up in this build of MiniVidCut.</p>}
    {error && <p className="yt-problem" role="alert">{error}</p>}
    {connecting && <p className="yt-empty" role="status">Finish signing in in your browser…</p>}
    <div className="yt-actions">
      {connecting
        ? <button className="button outline small" onClick={tiktok.cancelConnect}>Cancel</button>
        : <button className="button primary small" disabled={!configured || busy !== null} onClick={() => void tiktok.connect()}>
          {accounts.length ? <Plus size={13} /> : <LogIn size={13} />} {accounts.length ? 'Connect another account' : 'Connect an account'}</button>}
    </div>
    <p className="yt-note">
      Clips are sent to your TikTok drafts. Open TikTok to add a caption and post them. TikTok only lets a few videos wait there at a time.
      Your videos go straight from this PC to TikTok, and MiniVidCut never sees your TikTok password.
    </p>
    <ul className="yt-links">{LINKS.map(([href, name]) => <li key={href}>
      <a className="source-arrow-link" href={href} target="_blank" rel="noopener noreferrer" title="Open Source" aria-label={`Open: ${name}`}>↗</a> <strong>{name}</strong>
    </li>)}</ul>
  </div>
}
