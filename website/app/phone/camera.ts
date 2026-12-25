import { checkOffer, mailbox, networkError, PairError } from "./pairing";
import { bitrateFor, holdHint, lower, shortFor, sizeLabel, sizesFor, START, tiltFor, type Ask, type Quality } from "./choices";

type View = {
  status: string;
  size: string;
  recording: boolean;
  live: boolean;
  warning: string;
  busy: boolean;
  /** The microphone is on and being sent. */
  mic: boolean;
  /** Sizes this camera can send. */
  sizes: number[];
  hint: string;
};

function profile(value: Ask): Ask {
  const clamp = (n: number | undefined, max: number) => Number.isInteger(n) && n! > 0 ? Math.min(n!, max) : max;
  return {
    width: clamp(value.width, 3840), height: clamp(value.height, 3840),
    fps: clamp(value.fps, 60), bitrate: clamp(value.bitrate, 24_000_000),
    most: value.most === undefined ? undefined : clamp(value.most, 2160),
    limit: value.limit === undefined ? undefined : clamp(value.limit, 2160),
    hold: typeof value.hold === "string" ? value.hold : "",
  };
}

// Everything here is a wish, never a condition: a camera that cannot do it sends what it has.
// Phone browsers measure along the sensor, which is wide, however the phone is held.
function limits(short: number, fps: number): MediaTrackConstraints {
  return { width: { ideal: Math.round(short * 16 / 9) }, height: { ideal: short }, frameRate: { ideal: fps } };
}

export function camera(video: HTMLVideoElement, update: (patch: Partial<View>) => void, end: (message: string) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const pc = new RTCPeerConnection({ iceServers: [] });
  let wanted: Ask = { width: 1920, height: 1080, fps: 30, bitrate: 10_000_000 };
  let quality: Quality = START;
  let ceiling = 2160;
  let turn = 0;
  let voice: MediaStreamTrack | undefined;
  let voiceSender: RTCRtpSender | undefined;
  let voiceWait = 0;
  let watch = 0;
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
    clearTimeout(voiceWait);
    clearInterval(watch);
    track?.stop();
    voice?.stop();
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
    const short = Math.min(width ?? 0, height ?? 0);
    update({
      size: width && height ? width + " × " + height : "",
      hint: holdHint(wanted.hold, width ?? 0, height ?? 0, turn)
        || (short && short < Math.min(720, shortFor(quality, wanted, ceiling)) ? "This camera gives a small picture. It still records, only softer." : ""),
    });
    send({ type: "camera", width, height, fps: frameRate, front, turn });
  }

  // A phone whose screen is locked keeps sending an upright picture when it is turned, so feel
  // which way is down and let the computer turn it. Safari asks permission for this, which is
  // not worth a prompt: Rotate on the computer does the same.
  let leaning = 0;
  let since = 0;
  function feel({ accelerationIncludingGravity: pull }: DeviceMotionEvent) {
    if (pull?.x == null || pull.y == null) return;
    const next = tiltFor(pull.x, pull.y, screen.orientation?.angle ?? 0, front);
    if (next === null) return;
    if (next !== leaning) { leaning = next; since = performance.now(); }
    // Long enough that the page has turned by itself if it was going to.
    else if (next !== turn && performance.now() - since > 700) { turn = next; report(); }
  }
  if ("DeviceMotionEvent" in window && !("requestPermission" in DeviceMotionEvent))
    window.addEventListener("devicemotion", feel, { signal });

  const sending = () => {
    const { width, height } = track?.getSettings() ?? {};
    return Math.min(shortFor(quality, wanted, ceiling), width && height ? Math.min(width, height) : 2160);
  };

  function ease(message: string) {
    const next = lower(sending());
    if (next >= sending()) return;
    ceiling = next;
    update({ warning: message + " Sending " + sizeLabel(next) + " instead." });
    void adjust();
  }

  // Some phones offer 4K and then cannot encode it. When far fewer frames leave than the camera
  // delivers, a smaller picture that moves is worth more than a sharp one that does not.
  let behind = 0;
  async function check() {
    if (!sender || document.hidden || pc.connectionState !== "connected") { behind = 0; return; }
    let source = 0;
    let sent = -1;
    (await sender.getStats()).forEach(item => {
      if (item.type === "media-source") source = item.framesPerSecond ?? 0;
      if (item.type === "outbound-rtp") sent = item.framesPerSecond ?? -1;
    });
    behind = source > 5 && sent >= 0 && sent < source * .6 ? behind + 1 : 0;
    if (behind < 4 || signal.aborted) return;
    behind = 0;
    ease("This is too much for the phone or the Wi-Fi.");
  }

  async function open(useFront: boolean) {
    track?.stop(); // Mobile browsers may hold only one lens at a time.
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { ...limits(shortFor(quality, wanted, ceiling), wanted.fps), facingMode: { ideal: useFront ? "user" : "environment" } },
      audio: false,
    });
    const next = stream.getVideoTracks()[0];
    if (signal.aborted) { next.stop(); return; }
    track = next;
    next.onended = () => {
      if (track === next) finish("Camera interrupted. Reconnect from MiniVidCut.");
    };
    front = (next.getSettings().facingMode ?? (useFront ? "user" : "environment")) === "user";
    const most = next.getCapabilities?.();
    const reach = most?.width?.max && most.height?.max ? Math.min(most.width.max, most.height.max) : undefined;
    update({ sizes: sizesFor(reach) });
    video.srcObject = stream;
    // A pairing always starts by sending its first settings; after that a new lens needs them again.
    if (sender) { await sender.replaceTrack(next); await adjust(); }
    report();
  }

  async function configure(p: Ask) {
    wanted = profile(p);
    await adjust();
  }

  async function adjust() {
    const short = shortFor(quality, wanted, ceiling);
    // A camera that will not change keeps the size it has, and that is what gets recorded.
    await track?.applyConstraints(limits(short, wanted.fps)).catch(() => {});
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
      const down = live > short ? live / short : 1;
      for (const encoding of params.encodings) {
        encoding.maxBitrate = bitrateFor(live ? Math.min(live, short) : short, wanted.fps);
        encoding.maxFramerate = wanted.fps;
        encoding.scaleResolutionDownBy = down;
      }
      // A recording needs a sharp picture more than every frame: under strain the phone
      // drops frames rather than size, and the recorder repeats a frame it is missing.
      if (sharp) params.degradationPreference = "maintain-resolution";
      await sender!.setParameters(params);
    };
    // A browser that does not know the preference refuses the whole change, so ask once more without it.
    await send(true).catch(() => send(false)).catch(() => {});
    report();
  }

  function mute(message = "") {
    voice?.stop();
    voice = undefined;
    clearTimeout(voiceWait);
    void voiceSender?.replaceTrack(null).catch(() => {});
    update({ mic: false, warning: message });
  }

  async function mic(on: boolean) {
    if (!on) { mute(); send({ type: "sound", on: false }); return; }
    update({ busy: true, warning: "" });
    try {
      // As it is heard: the computer has its own clean-up, which works better on the whole sound.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
      const next = stream.getAudioTracks()[0];
      if (signal.aborted) { next.stop(); return; }
      voice = next;
      next.onended = () => {
        if (voice === next) { mute("The microphone was interrupted. Tap Unmute mic to use it again."); send({ type: "sound", on: false }); }
      };
      send({ type: "sound", on: true });
      if (voiceSender) { await voiceSender.replaceTrack(next); update({ mic: true }); }
      else voiceWait = window.setTimeout(() => mute("Update MiniVidCut on your computer to use this microphone."), 5000);
    } catch (error) {
      if (signal.aborted) return;
      const refused = error instanceof DOMException && error.name === "NotAllowedError";
      mute(refused ? "The microphone is blocked. Allow it for this page in your browser settings, then tap Unmute mic. The camera keeps working."
        : "The microphone is unavailable. Close other apps that use it and try again.");
      send({ type: "sound", on: false });
    } finally {
      if (!signal.aborted) update({ busy: false });
    }
  }

  // The computer asks for sound over the connection that is already open, and only after the
  // microphone was unmuted here.
  async function connectVoice(sdp: string) {
    checkOffer(sdp, true);
    await pc.setRemoteDescription({ type: "offer", sdp });
    const line = pc.getTransceivers().find(item => item.receiver.track.kind === "audio");
    if (!line) return;
    line.direction = "sendonly";
    await line.sender.replaceTrack(voice ?? null);
    await pc.setLocalDescription(await pc.createAnswer());
    const params = line.sender.getParameters();
    params.encodings?.forEach(encoding => { encoding.maxBitrate = 96_000; });
    await line.sender.setParameters(params).catch(() => {});
    voiceSender = line.sender;
    clearTimeout(voiceWait);
    send({ type: "answer", sdp: pc.localDescription?.sdp });
    if (voice) update({ mic: true });
  }

  pc.ondatachannel = ({ channel: control }) => {
    if (control.label !== "control" || channel) { control.close(); return; }
    channel = control;
    control.onopen = report;
    control.onclose = () => finish();
    control.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 16384 || signal.aborted) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      switch (msg?.type) {
        case "stop": finish(); break;
        case "recording": update({ recording: msg.active === true }); break;
        case "ping": send({ type: "pong", id: msg.id, time: performance.timeOrigin + performance.now() }); break;
        case "profile": void configure(msg).catch(() => {}); break;
        case "sound": if (msg.on === false && voice) mute(typeof msg.why === "string" ? msg.why.slice(0, 200) : ""); break;
        case "offer": void connectVoice(msg.sdp).catch(() => mute("The microphone could not be connected.")); break;
      }
    };
  };
  pc.onconnectionstatechange = () => {
    if (signal.aborted) return;
    if (pc.connectionState === "connected") {
      clearTimeout(timeout);
      update({ live: true, status: "Connected to " + name });
      void stayAwake();
      if (!watch) watch = window.setInterval(() => void check().catch(() => {}), 2000);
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

  return {
    start, flip, close, mic,
    quality(next: Quality) {
      quality = next;
      // Choosing again is asking to try again.
      ceiling = 2160;
      update({ warning: "" });
      void adjust();
    },
    strain(high: boolean) {
      send({ type: "strain", high });
      if (high && quality === "best" && sending() > 1080) ease("Your phone is working hard.");
    },
    stop() { send({ type: "stop" }); finish(); },
  };
}
