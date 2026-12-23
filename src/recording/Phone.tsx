import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import { recorder, type Pairing } from './client'

export function Phone({ pairing, busy, problem, renew, close }: {
  pairing: Pairing | null; busy: boolean; problem: string; renew: () => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [code, setCode] = useState('')
  const [failure, setFailure] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  const requestCode = async () => {
    if (!pairing) return
    setLoading(true)
    try { setCode(await recorder.phoneCode(pairing.room)); setFailure('') }
    catch (error) { setFailure(String(error)) }
    finally { setLoading(false) }
  }
  return createPortal(<dialog ref={dialog} className="rec-ask rec-phone" aria-labelledby="phone-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }} onKeyDown={event => event.stopPropagation()}>
    <h2 id="phone-title">Phone camera</h2>
    {busy ? <p role="status">Creating a private pairing link…</p> : pairing && <>
      {problem ? <p role="alert">{problem}</p> : <>
        <p>Join the same Wi-Fi, scan this code and tap <b>Start camera</b>. The link expires in two minutes.</p>
        <QRCodeSVG className="rec-phone-qr" value={pairing.url} title="Scan to pair this phone" size={208} marginSize={4} />
        <p>Pairing uses the internet. Picture and sound stay on your network. The phone’s microphone is off until you tap <b>Unmute mic</b> on it. Keep the camera page open.</p>
        {pairing.firewall === false && <p role="status">No private Windows Firewall rule detected. If prompted, allow MiniVidCut on private networks only.</p>}
        {code ? <p role="status">Open minividcut.zionstack.com/phone and enter <strong>{code}</strong></p> : <>
          <button type="button" className="ui-button" disabled={loading} onClick={requestCode}>Show six-digit code</button>
          <p>This shares the pairing key with the pairing service for up to two minutes.</p>
        </>}
        {failure && <p role="alert">{failure}</p>}
      </>}
      <footer>
        <button type="button" className="ui-button" onClick={close}>Cancel</button>
        <button type="button" className="ui-button primary" onClick={renew}>New code</button>
      </footer>
    </>}
  </dialog>, document.body)
}
