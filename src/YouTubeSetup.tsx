import { confirm } from '@tauri-apps/plugin-dialog'
import { LoaderCircle, LogIn, Plus } from 'lucide-react'
import { useYouTube } from './useYouTube'
import { channelInitial } from './youtube'
import type { YouTubeChannel } from './youtube'

const LINKS: [string, string][] = [
  ['https://www.youtube.com/t/terms', 'YouTube Terms of Service'],
  ['https://policies.google.com/privacy', 'Google Privacy Policy'],
  ['https://myaccount.google.com/permissions', 'Revoke MiniVidCut’s access in your Google account'],
]

function Avatar({ channel }: { channel: YouTubeChannel }) {
  return channel.avatar
    ? <img className="yt-avatar" src={channel.avatar} alt="" />
    : <span className="yt-avatar empty" aria-hidden="true">{channelInitial(channel)}</span>
}

/**
 * Connects YouTube channels. Each channel signs in through Google in the
 * browser, so MiniVidCut never sees a password, and its sign-in stays in
 * Windows Credential Manager on this PC.
 */
export function YouTubeSetup({ visible = true }: { visible?: boolean }) {
  const youtube = useYouTube(visible)
  const { channels, configured, loaded, busy, error } = youtube
  const connecting = busy === 'connect'

  async function remove(channel: YouTubeChannel) {
    const agreed = await confirm(
      `Disconnect ${channel.title}? MiniVidCut forgets this channel on this PC and asks Google to end its access. Videos already on YouTube stay where they are.`,
      { title: 'Disconnect channel?', okLabel: 'Disconnect' },
    )
    if (agreed) await youtube.disconnect(channel.id)
  }

  return <div className="yt-setup">
    <div className="yt-list" aria-label="Connected channels">
      {channels.map(channel => <div className="yt-row" key={channel.id}>
        <Avatar channel={channel} />
        <div className="settings-row-text">
          <b>{channel.title}</b>
          <small>{channel.handle ?? 'Connected'}</small>
        </div>
        {busy === channel.id
          ? <LoaderCircle size={16} className="spin" aria-label="Disconnecting" />
          : <button className="button ghost small" disabled={busy !== null} aria-label={`Disconnect ${channel.title}`}
            onClick={() => void remove(channel)}>Disconnect</button>}
      </div>)}
      {loaded && !channels.length && configured && !connecting && <p className="yt-empty">No channel connected yet.</p>}
    </div>
    {loaded && !configured && <p className="yt-problem" role="status">YouTube publishing isn’t set up in this build of MiniVidCut.</p>}
    {error && <p className="yt-problem" role="alert">{error}</p>}
    {connecting && <p className="yt-empty" role="status">Finish signing in in your browser…</p>}
    <div className="yt-actions">
      {connecting
        ? <button className="button outline small" onClick={youtube.cancelConnect}>Cancel</button>
        : <button className="button primary small" disabled={!configured || busy !== null} onClick={() => void youtube.connect()}>
          {channels.length ? <Plus size={13} /> : <LogIn size={13} />} {channels.length ? 'Connect another channel' : 'Connect a channel'}</button>}
    </div>
    <p className="yt-note">
      Google asks which account to use. If it has several channels, pick the one to connect, then run this again for the others.
      Your videos go straight from this PC to YouTube, and MiniVidCut never sees your Google password.
    </p>
    <ul className="yt-links">{LINKS.map(([href, name]) => <li key={href}>
      <a className="source-arrow-link" href={href} target="_blank" rel="noopener noreferrer" title="Open Source" aria-label={`Open: ${name}`}>↗</a> <strong>{name}</strong>
    </li>)}</ul>
  </div>
}
