import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import { recorder, type Pairing } from './client'

export function Phone({ pairing, busy, problem, renew, close }: {
  pairing: Pairing | null; busy: boolean; problem: string; renew: () => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [code, setCode] = useState('')
  const [failure, setFailure] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  const room = pairing?.room
  // The code is ready beside the QR, for a phone that cannot scan. Scanning works without it.
  const requestCode = useCallback(async () => {
    if (!room) return
    setFailure('')
    try { setCode(await recorder.phoneCode(room)) } catch (error) { setFailure(String(error)) }
  }, [room])
  useEffect(() => { void requestCode() }, [requestCode])
  return createPortal(<dialog ref={dialog} className="rec-ask rec-phone" aria-labelledby="phone-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }} onKeyDown={event => event.stopPropagation()}>
    <h2 id="phone-title">Phone camera</h2>
    {busy ? <p role="status">Creating a private pairing link…</p> : pairing && <>
      {problem ? <p role="alert">{problem}</p> : <>
        <p>Join the same Wi-Fi, then scan the code or type the address on your phone. Both expire in two minutes.</p>
        <div className="rec-phone-ways">
          <section aria-labelledby="phone-scan">
            <h3 id="phone-scan">Scan</h3>
            <QRCodeSVG className="rec-phone-qr" value={pairing.url} title="Scan to pair this phone" size={176} marginSize={4} />
          </section>
          <section aria-labelledby="phone-type">
            <h3 id="phone-type">Or type it in</h3>
            <p>1. Open this address in your phone’s browser</p>
            <b className="rec-phone-link">minividcut.zionstack.com/phone</b>
            <p>2. Enter this code</p>
            {failure ? <div role="alert">{failure} <button type="button" className="ui-button" onClick={() => void requestCode()}>Try again</button></div>
              : <strong role="status" aria-label={code ? `Code ${code.split('').join(' ')}` : undefined}>{code ? `${code.slice(0, 3)} ${code.slice(3)}` : <small>Getting your code…</small>}</strong>}
          </section>
        </div>
        <p>Then tap <b>Start camera</b> and keep that page open. Picture and sound stay on your network, and the phone’s microphone is off until you tap <b>Unmute mic</b>. Pairing uses the internet, so don’t share either code.</p>
        {pairing.firewall === false && <p role="status">No private Windows Firewall rule detected. If prompted, allow MiniVidCut on private networks only.</p>}
      </>}
      <footer>
        <button type="button" className="ui-button" onClick={close}>Cancel</button>
        <button type="button" className="ui-button primary" onClick={renew}>New code</button>
      </footer>
    </>}
  </dialog>, document.body)
}
