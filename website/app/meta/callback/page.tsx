"use client";

import { useEffect } from "react";

// Facebook only sends people back to an https address registered for the app, so
// after "Connect Facebook" in MiniVidCut it lands here, and this page hands the
// answer on to the app, which is listening on its own PC. The destination is fixed
// to that PC's loopback address, and only the sign-in answer is passed along, so
// this page cannot be used to send anyone anywhere else. Nothing is stored or logged.
const APP = "http://127.0.0.1:53684/meta/callback";
const PASS = ["code", "state", "error"];

export default function MetaCallback() {
  useEffect(() => {
    const here = new URLSearchParams(window.location.search);
    const forward = new URLSearchParams();
    for (const name of PASS) {
      const value = here.get(name);
      if (value) forward.set(name, value);
    }
    window.location.replace(`${APP}?${forward.toString()}`);
  }, []);

  return (
    <div className="wrap">
      <div className="prose">
        <h1>Returning to MiniVidCut…</h1>
        <p>If nothing happens, make sure MiniVidCut is open on this computer, then try connecting again from Settings.</p>
      </div>
    </div>
  );
}
