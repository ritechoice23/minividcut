import { invoke } from '@tauri-apps/api/core'
import { ChannelAvatar } from '../ChannelAvatar'
import type { EditDocument } from '../edit-doc.ts'
import { postText } from '../edit-post.ts'
import { postedBefore, type Account, type EditUpload, type PostChoice } from '../edit-upload.ts'
import { arrivedText, DESTINATION_NAME, PRIVACY_OPTIONS } from '../publish'
import { Choice, Toggle } from '../ui/controls'
import { useMeta } from '../useMeta'
import { useTikTok } from '../useTikTok'
import { useYouTube } from '../useYouTube'
import { again, againPicture, choose } from './upload-store.ts'

const WHO = [...PRIVACY_OPTIONS, { value: 'timed' as const, label: 'Public at a set time', detail: 'Sent now as private. YouTube makes it public at that time.' }]
const open = (url: string) => void invoke('open_external', { url }).catch(() => {})
/** A moment as a date field writes it, in the person's own time. */
const local = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** The accounts connected in the app, shared with Clips, and the ways to connect more. */
export function useAccounts(active: boolean) {
  const [youtube, tiktok, meta] = [useYouTube(active), useTikTok(active), useMeta(active)]
  const accounts: Account[] = [
    ...youtube.channels.map(channel => ({ key: `youtube:${channel.id}`, destination: 'youtube' as const, id: channel.id, title: channel.title, avatar: channel.avatar })),
    ...meta.accounts.map(account => ({ key: `${account.kind}:${account.id}`, destination: account.kind, id: account.id, title: account.name, avatar: account.avatar })),
    ...tiktok.accounts.map(account => ({ key: `tiktok:${account.id}`, destination: 'tiktok' as const, id: account.id, title: account.name, avatar: account.avatar })),
  ]
  const services = [
    { name: 'YouTube', for: ['youtube'], ...youtube, connect: () => void youtube.connect() },
    { name: 'Facebook and Instagram', for: ['facebook', 'instagram'], ...meta, connect: () => void meta.connect() },
    { name: 'TikTok', for: ['tiktok'], ...tiktok, connect: () => void tiktok.connect() },
  ].filter(service => service.configured)
  return { accounts, services, loaded: youtube.loaded && tiktok.loaded && meta.loaded }
}
export type Accounts = ReturnType<typeof useAccounts>

function Connect({ services, first }: { services: Accounts['services']; first: boolean }) {
  const waiting = services.find(service => service.busy === 'connect')
  const buttons = <>
    {waiting ? <p className="note" role="status">Finish signing in to {waiting.name} in your browser. <button type="button" className="text-button" onClick={waiting.cancelConnect}>Cancel</button></p>
      : <div className="edit-actions">{services.map(service => <button key={service.name} type="button" className="button outline small" onClick={service.connect}>{service.name}</button>)}</div>}
    {services.map(service => service.error && <p key={service.name} className="note bad" role="alert">{service.error}</p>)}
  </>
  return first ? buttons : <details className="post-connect" open={waiting ? true : undefined}><summary>Connect another account</summary>{buttons}</details>
}

/** Where the video goes, and how it is shown there. Nothing is ticked until the person does it. */
export function PostTo({ doc, choice, list, found, say }: { doc: EditDocument; choice: PostChoice; list: readonly EditUpload[]; found: Accounts; say: (text: string) => void }) {
  const { accounts, services, loaded } = found
  const set = (patch: Partial<PostChoice>) => choose(doc.id, patch)
  const copy = async () => { try { await navigator.clipboard.writeText([doc.post?.title, postText(doc)].filter(Boolean).join('\n\n')); say('Text copied.') } catch { say('It could not be copied. Select the text and copy it by hand.') } }
  const youtubeFirst = accounts.find(account => account.destination === 'youtube' && choice.accounts.includes(account.key))
  return <section aria-label="Post to">
    <div className="post-head"><h3>Post to</h3></div>
    {accounts.map(account => {
      const on = choice.accounts.includes(account.key)
      const before = postedBefore(list, doc.id, account)
      return <div key={account.key} className={`post-to${on ? ' on' : ''}`}>
        <label><input type="checkbox" checked={on} onChange={() => set({ accounts: on ? choice.accounts.filter(key => key !== account.key) : [...choice.accounts, account.key] })} />
          <ChannelAvatar channel={account} size={26} /><span><b>{DESTINATION_NAME[account.destination]}</b><small>{account.title}</small></span></label>
        {before?.state.is === 'posted' && <small className="note">Posted here on {new Date(before.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}. {before.state.url && <button type="button" className="text-button" onClick={() => before.state.is === 'posted' && open(before.state.url)}>Open</button>}</small>}
        {on && account === youtubeFirst && <div className="post-to-more">
          <Choice label="Who can watch on YouTube" value={choice.who} options={WHO} onChange={who => set({ who, ...(who === 'timed' && !choice.at && { at: local(Math.ceil((Date.now() + 86_400_000) / 3_600_000) * 3_600_000) }) })} />
          {choice.who === 'timed' && <input type="datetime-local" aria-label="When it goes public" value={choice.at} min={local(Date.now() + 600_000)} onChange={event => set({ at: event.target.value })} />}
          <Toggle label="Made for kids" on={choice.kids} onChange={kids => set({ kids })} />
        </div>}
        {on && account.destination === 'tiktok' && <small className="note">It arrives in your TikTok inbox without the text. Finish it in the TikTok app. <button type="button" className="text-button" onClick={() => void copy()}>Copy text</button></small>}
        {on && (account.destination === 'facebook' || account.destination === 'instagram') && <small className="note">Public as soon as it arrives, as a Reel.{doc.format === 'landscape' ? ' Reels are made for tall videos, and this one is wide.' : ''}</small>}
      </div>
    })}
    {!services.length ? loaded && <p className="note">Posting is not set up in this version of the app. Save the video to your computer and post it by hand.</p>
      : <>{!accounts.length && <p className="note">Connect an account to post from here. It is also used in Clips.</p>}<Connect services={services} first={!accounts.length} /></>}
  </section>
}

/** What became of a post, account by account. */
export function PostStates({ batch, list, services, startOver }: { batch: readonly EditUpload[]; list: readonly EditUpload[]; services: Accounts['services']; startOver: () => void }) {
  const posted = batch.filter(upload => upload.state.is === 'posted').length
  const busy = batch.some(upload => upload.state.is === 'waiting' || upload.state.is === 'sending')
  return <section aria-label="Posting">
    <div className="post-head"><h3>{busy ? 'Posting' : posted === batch.length ? 'Posted' : `${posted} of ${batch.length} posted`}</h3></div>
    {batch.map(upload => {
      const { state, picture } = upload
      const name = DESTINATION_NAME[upload.destination]
      const service = services.find(entry => entry.for.includes(upload.destination))
      const twice = state.is === 'posted' && list.some(other => other.batch !== upload.batch && other.at < upload.at && other.state.is === 'posted' && other.destination === upload.destination && other.state.videoId === state.videoId)
      return <div key={upload.id} className={`post-to ${state.is === 'failed' ? 'failed' : 'on'}`}><b>{name}</b><small>{upload.accountName}</small>
        {state.is === 'waiting' && <p className="note">Waiting for its turn.</p>}
        {state.is === 'sending' && <><progress max={1} value={state.fraction} aria-label={`Sending to ${name}`} /><small>{state.fraction >= 1 ? `Sent. Waiting for ${name} to answer.` : `${Math.floor(state.fraction * 100)}% sent`}</small></>}
        {state.is === 'canceled' && <><p className="note">Stopped.</p><div className="edit-actions"><button type="button" className="button outline small" onClick={() => again([upload.id])}>Send it after all</button></div></>}
        {state.is === 'posted' && <p className="note"><span className="good">{twice ? 'This video was already there, so it was not sent twice.' : upload.destination === 'youtube' && upload.publishAt ? `Sent. It goes public on ${new Date(upload.publishAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.` : upload.destination === 'youtube' ? `Posted as ${upload.privacy}.` : `It is ${arrivedText(upload.destination)}.`}</span>{twice && ' Change its title in YouTube Studio.'} {state.url && <button type="button" className="text-button" onClick={() => open(state.url)}>Open {name}</button>}</p>}
        {state.is === 'posted' && picture?.is === 'waiting' && <p className="note">Sending the thumbnail…</p>}
        {picture?.is === 'refused' && <><p className="note bad" role="alert">{picture.why} The video is fine.</p><div className="edit-actions"><button type="button" className="button outline small" onClick={() => againPicture(upload.id)}>Send the thumbnail again</button></div></>}
        {state.is === 'failed' && <><p className="note bad" role="alert">{state.why}</p><div className="edit-actions">
          {state.reconnect && service && <button type="button" className="button outline small" disabled={!!service.busy} onClick={service.connect}>{service.busy === 'connect' ? 'Waiting for the browser…' : 'Connect again'}</button>}
          {!state.late && <button type="button" className="button outline small" onClick={() => again([upload.id])}>Try again</button>}</div></>}
        {state.is === 'failed' && service?.error && <p className="note bad" role="alert">{service.error}</p>}
      </div>
    })}
    {busy ? <p className="note">You can close this window and keep editing. If the app closes, posting goes on when it opens again.</p>
      : <button type="button" className="text-button" onClick={startOver}>Post it somewhere else, or with other settings</button>}
  </section>
}
