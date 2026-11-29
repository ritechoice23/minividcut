import { channelInitial } from './youtube'
import type { YouTubeChannel } from './youtube'

/**
 * A channel's picture, wherever the channel is shown. A channel with no
 * picture gets its first letter on a plain circle, so the place is never empty.
 */
export function ChannelAvatar({ channel, size = 36 }: { channel: Pick<YouTubeChannel, 'title' | 'avatar'>; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.42)) }
  return channel.avatar
    ? <img className="yt-avatar" style={style} src={channel.avatar} alt="" />
    : <span className="yt-avatar empty" style={style} aria-hidden="true">{channelInitial(channel)}</span>
}
