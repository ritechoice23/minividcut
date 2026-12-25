"use client";

import { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/Logo";
import { camera } from "./camera";
import { shown, sizeLabel, START, type Quality } from "./choices";
import { parseLink } from "./pairing";

const initial = { status: "", live: false, recording: false, size: "", busy: false, warning: "", mic: false, sizes: [] as number[], hint: "" };
type Battery = EventTarget & { level: number; charging: boolean };

export default function CameraView() {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<ReturnType<typeof camera> | null>(null);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [view, setView] = useState(initial);
  const [low, setLow] = useState(false);
  const [quality, setQuality] = useState<Quality>(START);
  const [pressure, setPressure] = useState(false);
  const active = !!view.status;

  useEffect(() => {
    function readLink() {
      if (!location.hash) return;
      const value = location.hash.slice(1);
      history.replaceState(history.state, "", location.pathname);
      session.current?.stop();
      try {
        parseLink(value);
        setError("");
        setLink(value);
      } catch {
        setLink("");
        setError("Invalid link. Scan a fresh QR code or enter the six digits.");
      }
    }
    readLink();
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
    }
    window.addEventListener("hashchange", readLink);
    return () => {
      window.removeEventListener("hashchange", readLink);
      session.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Browsers expose CPU pressure on some devices, never assume a temperature.
    type Observer = { observe: (source: string) => Promise<void>; disconnect: () => void };
    const ObserverType = (window as Window & {
      PressureObserver?: new (callback: (entries: { state: string }[]) => void) => Observer;
    }).PressureObserver;
    if (ObserverType) {
      const observer = new ObserverType(entries => {
        const state = entries.at(-1)?.state;
        setPressure(state === "serious" || state === "critical");
      });
      signal.addEventListener("abort", () => observer.disconnect());
      void observer.observe("cpu").catch(() => {});
    }
    const device = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    device.getBattery?.().then(battery => {
      if (signal.aborted) return;
      const check = () => setLow(!battery.charging && battery.level <= 0.2);
      check();
      battery.addEventListener("levelchange", check, { signal });
      battery.addEventListener("chargingchange", check, { signal });
    }).catch(() => {});
    return () => controller.abort();
  }, [active]);

  // Tell the computer too, so the size can be lowered there before the picture softens.
  useEffect(() => { session.current?.strain(pressure); }, [pressure, view.live]);

  function start() {
    if (session.current || !video.current) return;
    if (window.self !== window.top || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection || !crypto.subtle) {
      setError("Open this link in Safari on iPhone or Chrome on Android to use the camera.");
      return;
    }
    setLow(false);
    setPressure(false);
    setQuality(START);
    setError("");
    setView({ ...initial, status: "Opening camera…" });
    try {
      session.current = camera(video.current, patch => setView(v => ({ ...v, ...patch })), message => {
        session.current = null;
        setView(initial);
        setError(message);
        if (!message) { setLink(""); setCode(""); }
      });
    } catch {
      setView(initial);
      setError("Video connections are unavailable. Open this page in Safari or Chrome.");
      return;
    }
    void session.current.start(link || code);
  }

  const chosen = shown(quality, view.sizes);
  const notes = [
    low && "Low battery. Plug in your phone.",
    pressure && "High CPU load. Keep your phone cool or choose a smaller size.",
    view.warning, view.hint,
  ].filter(note => typeof note === "string" && note !== "") as string[];

  return (
    <section className={active ? "phone-camera running" : "phone-camera"} aria-label="Phone camera">
      <video ref={video} muted playsInline autoPlay hidden={!active} aria-label="Camera preview" />
      {active ? <>
        <div className="phone-status">
          <div role="status">
            {view.recording && <strong>● Recording</strong>}
            <span>{view.status}</span>
            <small>{view.size}</small>
          </div>
          <div role="status" className={notes.length ? "phone-note" : undefined}>
            {notes.length ? notes.map(note => <div key={note}>{note}</div>) : "Keep this page open"}
          </div>
        </div>
        <div className="phone-buttons">
          <button disabled={!view.live || view.busy} onClick={() => session.current?.flip()}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" strokeWidth="2" fill="none">
              <path d="M21 4v6h-6M3 20v-6h6M4 9a9 9 0 0 1 17 1M20 15a9 9 0 0 1-17-1" />
            </svg>Flip camera
          </button>
          <button className={view.mic ? "on" : undefined} aria-pressed={view.mic} disabled={!view.live || view.busy}
            onClick={() => session.current?.mic(!view.mic)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" strokeWidth="2" fill="none">
              <path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3" />
              {!view.mic && <path d="M3 3l18 18" />}
            </svg>{view.mic ? "Mute mic" : "Unmute mic"}
          </button>
          <label className="phone-size">
            <b aria-hidden="true">{chosen === "best" ? "Best" : chosen === "match" ? "Match" : sizeLabel(chosen)}</b>Quality
            <select aria-label="Quality" value={chosen} disabled={!view.live} onChange={event => {
              const next = event.target.value;
              const picked = next === "best" || next === "match" ? next : Number(next);
              setQuality(picked);
              session.current?.quality(picked);
            }}>
              <option value="best">Best this camera has</option>
              <option value="match">Match the recording</option>
              {view.sizes.map(size => <option key={size} value={size}>{sizeLabel(size)}</option>)}
            </select>
          </label>
          <button onClick={() => session.current?.stop()}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="#ff7a6b"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>Stop camera
          </button>
        </div>
      </> : (
        <form onSubmit={event => { event.preventDefault(); start(); }}>
          <div className="brand"><LogoMark />MiniVidCut</div>
          <h1>Phone camera</h1>
          <p>{link ? "Only continue if you scanned the code on your own computer." :
            "On your computer, open Record → Add → Phone camera. Scan the QR code or enter the six digits here."}</p>
          {!link && <label>Pairing code
            <input inputMode="numeric" autoComplete="off" required pattern="[0-9]{6}" placeholder="000000"
              value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>}
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={!link && code.length !== 6}>Start camera</button>
          {link && <button type="button" onClick={() => { setLink(""); setError(""); }}>Use a code instead</button>}
          <small>Use the same Wi-Fi. Pairing needs internet access. Video goes directly to your computer. Your microphone stays off until you unmute it.</small>
          {!link && <small>Only enter a code from your own computer. The pairing service deletes it after two minutes.</small>}
        </form>
      )}
    </section>
  );
}
