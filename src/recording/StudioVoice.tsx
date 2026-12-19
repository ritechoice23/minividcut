import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke } from '@tauri-apps/api/core'
import { AudioLines, Play, Square, X } from 'lucide-react'
import { Slider } from './parts'

export type VoiceSource = { path: string; range?: [number, number]; initialTrack?: number; labels?: string[] }
type Result = { path: string; loudness: number; peak: number }

export function StudioVoice({ source, close }: { source: VoiceSource; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const context = useRef<AudioContext | null>(null)
  const player = useRef<AudioBufferSourceNode | null>(null)
  const preview = useRef<Float32Array | null>(null)
  const [tracks, setTracks] = useState<string[]>([])
  const [track, setTrack] = useState(source.initialTrack ?? 0)
  const [amount, setAmount] = useState(0)
  const [target, setTarget] = useState('standard')
  const [busy, setBusy] = useState('')
  const [playing, setPlaying] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  useEffect(() => {
    dialog.current?.showModal()
    let active = true
    void invoke<string[]>('studio_tracks', { path: source.path }).then(items => {
      if (active) setTracks(items)
    }, reason => { if (active) setError(String(reason)) })
    return () => { active = false; void context.current?.close() }
  }, [source.path])

  const stop = () => {
    player.current?.stop()
    player.current = null
    setPlaying('')
  }
  const change = () => {
    stop()
    preview.current = null
    setResult(null)
    setError('')
  }
  const request = { path: source.path, range: source.range, track, target, amount: amount / 100 }
  const listen = async (side: string) => {
    stop()
    if (side === playing) return
    setError('')
    setBusy('Preparing comparison…')
    try {
      const audio = context.current ??= new AudioContext()
      await audio.resume()
      preview.current ??= new Float32Array(await invoke<ArrayBuffer>('studio_compare', { request }))
      const data = preview.current
      const frames = data.length / 4
      const offset = side === 'Before' ? 0 : frames * 2
      const buffer = audio.createBuffer(2, frames, 48000)
      for (let channel = 0; channel < 2; channel++) {
        const samples = buffer.getChannelData(channel)
        for (let i = 0; i < frames; i++) samples[i] = data[offset + 2 * i + channel]
      }
      const node = audio.createBufferSource()
      node.buffer = buffer
      node.connect(audio.destination)
      node.onended = () => { if (player.current === node) setPlaying('') }
      player.current = node
      node.start()
      setPlaying(side)
    } catch (reason) { setError(String(reason)) }
    finally { setBusy('') }
  }
  const save = async () => {
    stop()
    setError('')
    setBusy('Saving a copy…')
    try { setResult(await invoke<Result>('studio_render', { request })) }
    catch (reason) { setError(String(reason)) }
    finally { setBusy('') }
  }
  const disabled = Boolean(busy) || !tracks[track]
  return createPortal(<dialog ref={dialog} className="rec-ask studio-voice" aria-labelledby="voice-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }} onKeyDown={event => event.stopPropagation()}>
    <header className="rec-row"><AudioLines size={19} /><h2 id="voice-title">Improve voice</h2>
      <button type="button" className="rec-icon" disabled={!!busy} aria-label="Close" onClick={close}><X size={16} /></button></header>
    <p>The copy includes only the selected sound. {source.range ? 'It uses the original clip range without edits, captions or music.' : 'The original take and all its tracks stay intact.'}</p>
    <div className="voice-tracks" role="group" aria-label="Audio track">{tracks.map((name, index) =>
      <button key={index} className="rec-button" disabled={!!busy} aria-pressed={track === index}
        onClick={() => { change(); setTrack(index) }}>{source.labels?.[index] || name}</button>)}</div>
    <Slider label="Amount" value={amount} shown={amount + '%'} min={0} max={100} step={1} disabled={disabled}
      onChange={value => { change(); setAmount(value) }} />
    <div className="voice-ends"><span>Natural</span><span>Polished</span></div>
    <div className="rec-tabs" role="group" aria-label="Loudness">{['standard', 'podcast'].map(value =>
      <button key={value} disabled={disabled} aria-pressed={target === value} onClick={() => { change(); setTarget(value) }}>
        {value === 'standard' ? 'Standard · −14 LUFS' : 'Podcast · −16 LUFS'}</button>)}</div>
    <p>Compare the first 10 seconds at matched loudness.</p>
    <footer>{['Before', 'After'].map(side =>
      <button key={side} className="rec-button" disabled={disabled} onClick={() => void listen(side)}>
        {playing === side ? <Square size={13} /> : <Play size={13} />}{side}</button>)}
      <button className="rec-button primary" disabled={disabled || !!result} onClick={() => void save()}>Save video copy</button></footer>
    {busy && <p role="status">{busy}</p>}
    {error && <p role="alert">{error}</p>}
    {result && <p role="status">Saved {result.path}<br />Before encoding · {result.loudness.toFixed(1)} LUFS · {result.peak.toFixed(1)} dBTP</p>}
  </dialog>, document.body)
}
