const origin = "https://minividcut-pair.zionstack.com";
const expired = "This pairing has expired or is invalid. Get a new code in MiniVidCut.";
export const networkError = "Check that both devices are on the same Wi-Fi. Guest networks may block pairing. Try your phone’s hotspot.";

export class PairError extends Error {}

export function parseLink(value: string) {
  const match = /^([a-z2-7]{16})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!match) throw new PairError(expired);
  return { room: match[1], key: match[2] };
}

async function request(path: string, signal: AbortSignal, body?: Uint8Array<ArrayBuffer>) {
  const response = await fetch(origin + path, {
    signal, method: body ? "PUT" : "GET", body, credentials: "omit",
    cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
  }).catch(() => { throw new PairError("Pairing needs internet access. Check your connection and try again."); });
  if (response.status === 429) throw new PairError("Too many attempts. Wait a few minutes and try again.");
  if (response.status === 409) throw new PairError("Someone already used this link. Get a new code.");
  if (!response.ok) throw new PairError(expired);
  return response;
}

export async function mailbox(link: string, signal: AbortSignal) {
  if (/^\d{6}$/.test(link)) {
    const data = await (await request("/c/" + link, signal)).json();
    link = data.room + "." + data.key;
  }
  const { room, key } = parseLink(link);
  const bytes = Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/") + "="), c => c.charCodeAt(0));
  const secret = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  const path = "/r/" + room + "/";
  const encoder = new TextEncoder();
  function params(iv: Uint8Array<ArrayBuffer>, slot: string) {
    return { name: "AES-GCM", iv, additionalData: encoder.encode(path + slot) };
  }
  const packet = new Uint8Array(await (await request(path + "a", signal)).arrayBuffer());
  const plain = await crypto.subtle.decrypt(params(packet.slice(0, 12), "a"), secret, packet.slice(12))
    .catch(() => { throw new PairError(expired); });
  const offer = JSON.parse(new TextDecoder().decode(plain));
  return {
    offer,
    async answer(sdp: string) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(params(iv, "b"), secret, encoder.encode(JSON.stringify({ sdp })));
      const body = new Uint8Array(12 + encrypted.byteLength);
      body.set(iv);
      body.set(new Uint8Array(encrypted), 12);
      if (body.length > 4096) throw new PairError("Too many network interfaces. Disconnect any VPN and retry.");
      await request(path + "b", signal, body);
    },
  };
}

// The native receiver offers a single H.264 track and optional control channel. Once the
// microphone is unmuted it asks again, with a line that only receives Opus sound.
// Never pass arbitrary remote ICE addresses from a scanned link to the browser.
export function checkOffer(sdp: string, sound = false) {
  if (typeof sdp !== "string" || /\r(?!\n)/.test(sdp)) throw new PairError(expired);
  const media = sdp.split(/^m=/m).slice(1);
  const videos = media.filter(m => m.startsWith("video "));
  const sounds = media.filter(m => m.startsWith("audio "));
  if (sounds.length !== (sound ? 1 : 0) || sounds.some(m => !/^a=recvonly\r?$/m.test(m) || !/^a=rtpmap:\d+ opus\/48000/im.test(m)))
    throw new PairError("The microphone could not be connected.");
  if (videos.length !== 1 || media.some(m => !/^(video|application|audio) /.test(m)) ||
      !/^a=recvonly\r?$/m.test(videos[0]) || !/^a=rtpmap:\d+ H264\/90000\r?$/im.test(videos[0]) ||
      /^a=rtpmap:\d+ (?!H264\/|rtx\/)/im.test(videos[0])) {
    throw new PairError("MiniVidCut needs an H.264 video connection. Try another browser.");
  }
  const candidates = sdp.split(/\r?\n/).filter(l => /^a=candidate:/i.test(l));
  if (!candidates.length) throw new PairError(networkError);
  for (const line of candidates) {
    const parts = line.split(" ");
    const address = parts[4] ?? "";
    if (!/^a=candidate:\S+ 1 udp \d+ [0-9.]+ \d+ typ host( |$)/i.test(line) ||
        !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) ||
        address.split(".").length !== 4 ||
        address.split(".").some(n => !/^(0|[1-9]\d{0,2})$/.test(n) || Number(n) > 255)) {
      throw new PairError(networkError);
    }
  }
}
