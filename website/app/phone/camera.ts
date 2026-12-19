import { checkOffer, mailbox, networkError, PairError } from "./pairing";

type Profile = { width: number; height: number; fps: number; bitrate: number };
type View = {
  status: string;
  size: string;
  recording: boolean;
  live: boolean;
  warning: string;
  busy: boolean;
};

function profile(value: Profile): Profile {
  const clamp = (n: number, max: number) => Number.isInteger(n) && n > 0 ? Math.min(n, max) : max;
  return {
    width: clamp(value.width, 3840), height: clamp(value.height, 3840),
    fps: clamp(value.fps, 60), bitrate: clamp(value.bitrate, 24_000_000),
  };
}

function limits(p: Profile): MediaTrackConstraints {
  return { width: { ideal: p.width }, height: { ideal: p.height }, frameRate: { max: p.fps } };
}

export function camera(video: HTMLVideoElement, update: (patch: Partial<View>) => void, end: (message: string) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const pc = new RTCPeerConnection({ iceServers: [] });
  let wanted = { width: 1920, height: 1080, fps: 30, bitrate: 6_000_000 };
  let track: MediaStreamTrack | undefined;
  let sender: RTCRtpSender | undefined;
  let channel: RTCDataChannel | undefined;
  let wake: WakeLockSentinel | undefined;
  let front = false;
  let name = "MiniVidCut";
  let timeout = window.setTimeout(() => finish("Pairing timed out. Start again with a fresh code."), 60000);

  function close() {
    controller.abort();
    pc.ondatachannel = null;
    if (channel) channel.onclose = null;
    clearTimeout(timeout);
    track?.stop();
    video.srcObject = null;
    pc.close();
    void wake?.release();
  }

  function finish(message = "") {
    if (signal.aborted) return;
    close();
    end(message);
  }

  function send(data: object) {
    if (channel?.readyState === "open") channel.send(JSON.stringify(data));
  }

  async function stayAwake() {
    if (!navigator.wakeLock || document.hidden || signal.aborted || (wake && !wake.released)) return;
    const lock = await navigator.wakeLock.request("screen").catch(() => null);
    if (lock && signal.aborted) await lock.release();
    else if (lock) wake = lock;
  }

  function report() {
    if (!track || signal.aborted) return;
    const { width, height, frameRate } = track.getSettings();
    update({ size: width && height ? width + " × " + height : "" });
    send({ type: "camera", width, height, fps: frameRate, front });
  }

  async function open(useFront: boolean) {
    track?.stop(); // Mobile browsers may hold only one lens at a time.
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { ...limits(wanted), facingMode: { ideal: useFront ? "user" : "environment" } },
      audio: false,
    });
    const next = stream.getVideoTracks()[0];
    if (signal.aborted) { next.stop(); return; }
    track = next;
    next.onended = () => {
      if (track === next) finish("Camera interrupted. Reconnect from MiniVidCut.");
    };
    front = (next.getSettings().facingMode ?? (useFront ? "user" : "environment")) === "user";
    video.srcObject = stream;
    if (sender) await sender.replaceTrack(next);
    report();
  }

  async function configure(p: Profile) {
    wanted = profile(p);
    await track?.applyConstraints(limits(wanted));
    if (!sender || signal.aborted) return;
    const send = async (sharp: boolean) => {
      const params = sender!.getParameters();
      if (!params.encodings?.length) return;
      // A camera may keep its own size whatever we ask for, and then the computer would
      // decode a picture it is only going to shrink. Scaling at the sender makes the ask
      // binding: fewer pixels over the Wi-Fi, and fewer to decode at the other end.
      // Short side against short side: a phone held upright reports a tall picture, and
      // comparing heights would shrink a landscape ask to a narrow strip the computer
      // then has to stretch.
      const { width, height } = track?.getSettings() ?? {};
      const live = width && height ? Math.min(width, height) : 0;
      const want = Math.min(wanted.width, wanted.height);
      const down = live > want ? live / want : 1;
      for (const encoding of params.encodings) {
        encoding.maxBitrate = wanted.bitrate;
        encoding.scaleResolutionDownBy = down;
      }
      // A recording needs a sharp picture more than every frame: under strain the phone
      // drops frames rather than size, and the recorder repeats a frame it is missing.
      if (sharp) params.degradationPreference = "maintain-resolution";
      await sender!.setParameters(params);
    };
    // A browser that does not know the preference refuses the whole change, so ask once more without it.
    await send(true).catch(() => send(false));
    report();
  }

  pc.ondatachannel = ({ channel: control }) => {
    if (control.label !== "control" || channel) { control.close(); return; }
    channel = control;
    control.onopen = report;
    control.onclose = () => finish();
    control.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 1024 || signal.aborted) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      switch (msg?.type) {
        case "stop": finish(); break;
        case "recording": update({ recording: msg.active === true }); break;
        case "ping": send({ type: "pong", id: msg.id, time: performance.timeOrigin + performance.now() }); break;
        case "profile": void configure(msg).catch(() => finish("This camera cannot use that recording profile.")); break;
      }
    };
  };
  pc.onconnectionstatechange = () => {
    if (signal.aborted) return;
    if (pc.connectionState === "connected") {
      clearTimeout(timeout);
      update({ live: true, status: "Connected to " + name });
      void stayAwake();
    } else if (pc.connectionState === "disconnected") {
      update({ live: false, status: "Reconnecting…" });
      clearTimeout(timeout);
      timeout = window.setTimeout(() => finish(networkError), 10000);
    } else if (pc.connectionState === "failed") finish(networkError);
  };
  document.addEventListener("visibilitychange", stayAwake, { signal });
  window.addEventListener("pagehide", () => finish(), { signal });
  video.addEventListener("resize", report, { signal });

  async function start(link: string) {
    try {
      await open(false);
      if (signal.aborted || !track) return;
      void stayAwake();
      update({ status: "Connecting…" });
      const { offer, answer } = await mailbox(link, signal);
      if (signal.aborted) return;
      checkOffer(offer.sdp);
      if (typeof offer.name === "string" && offer.name.trim()) name = offer.name.slice(0, 64);
      await pc.setRemoteDescription({ type: "offer", sdp: offer.sdp });
      sender = pc.addTrack(track);
      await pc.setLocalDescription(await pc.createAnswer());
      if (pc.iceGatheringState !== "complete") {
        await new Promise<void>(resolve => {
          pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete") resolve(); };
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }
      if (signal.aborted) return;
      const sdp = pc.localDescription?.sdp;
      if (!sdp || !/^a=sendonly\r?$/m.test(sdp) || !/H264\/90000/i.test(sdp))
        throw new PairError("H.264 video is unavailable. Try Safari or Chrome.");
      await configure(offer.profile ?? wanted);
      await answer(sdp);
      if (!signal.aborted && pc.connectionState !== "connected") {
        clearTimeout(timeout);
        timeout = window.setTimeout(() => finish(networkError), 15000);
      }
    } catch (error) {
      if (error instanceof PairError) finish(error.message);
      else if (error instanceof DOMException && error.name === "NotAllowedError")
        finish("Allow camera access in your browser settings, then try again.");
      else finish(track ? "Could not pair. Get a fresh code and try again." : "Camera unavailable. Close other camera apps and try again.");
    }
  }

  async function flip() {
    update({ busy: true });
    const previous = front;
    try {
      await open(!previous);
      if (!signal.aborted) update({ warning: front === previous ? "No other camera available." : "" });
    } catch {
      if (!signal.aborted) {
        try { await open(previous); update({ warning: "Could not switch cameras." }); }
        catch { finish("Camera disconnected. Pair again to resume."); }
      }
    } finally {
      if (!signal.aborted) update({ busy: false });
    }
  }

  return { start, flip, close, strain(high: boolean) { send({ type: "strain", high }); }, stop() { send({ type: "stop" }); finish(); } };
}
