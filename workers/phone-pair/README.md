# Pairing mailbox

A phone and one computer have to agree on a WebRTC connection before the picture can go
straight across the Wi-Fi. Neither can reach the other until they have, so this holds two
short-lived blobs for them. It has their key only while a six-digit code stands for it. The video never comes near it.

## What it answers

```
PUT  /r/:room/:slot   the offer, then the answer. Written once, 4 KB, two minutes
GET  /r/:room/:slot   held open until the other side writes, or 25 seconds
POST /code            { room, key } -> { code }, for a phone that cannot scan
GET  /c/:code         { room, key }
```

The app generates both values. The room identifies the mailbox in the URL. The
six-digit code shares the key with the worker. From 2.3.0 the app asks for one with every pairing.

## Phone client protocol

The QR link ends in `/phone/#<room>.<key>`. Encode 10 random room bytes as lowercase
base32 and 32 random key bytes as base64url, both without padding. Publish the offer
before showing the QR. A typed code resolves to the same room and key.

Each slot holds a fresh 12-byte nonce, AES-256-GCM ciphertext of UTF-8 JSON and a
16-byte authentication tag, concatenated as binary. Authenticate the exact UTF-8
path (`/r/<room>/a` or `/r/<room>/b`) as additional data. Include all ICE candidates
in the SDP before writing. There is no trickle ICE or media relay.

- Slot a carries `{sdp, name, profile}`. Offer one recvonly H.264 video track with
  private IPv4 UDP host candidates. The computer name and profile are optional.
  A profile contains `width`, `height`, `fps` and `bitrate` in bits per second.
- Slot b carries `{sdp}` with the sendonly answer.
- The computer opens a WebRTC data channel named `control`. Send JSON with a
  `type` field. Use `recording` with a boolean `active`, `profile` with the four
  fields above, or `ping` with an `id`. The phone replies with `pong` including
  the same id and Unix time in milliseconds, and reports `camera` with available
  width, height, fps and a front-facing flag (`front`). Either side can send `stop`.

A slot is written once, so a room cannot be hijacked by being answered twice. Everything
disappears two minutes after the first write. One address may write or look up a code
sixty times in ten minutes.

## Running it

```powershell
npm run login
npm run deploy
```

`wrangler` is fetched by `npx` each time, so there is nothing to install and nothing to
keep up to date. The free plan is enough: Durable Objects give 100,000 requests and
100,000 rows written a day, and a pairing costs about five requests and three rows.

Deploying answers at `minividcut-pair.<your-subdomain>.workers.dev` straight away. Some
networks block `workers.dev`, so `wrangler.toml` also asks for
`minividcut-pair.zionstack.com`, and wrangler makes that DNS record and its certificate
on the next deploy. One level of subdomain on purpose: free Universal SSL covers the apex
and one level only, so `pair.minividcut.zionstack.com` would need the paid Advanced
Certificate Manager.

## Tests

`node --test workers/phone-pair/worker.test.mjs`, or the whole suite from the repository root. It runs
the worker in Node against a stand-in for Durable Object storage: no account, no network,
no wrangler, nothing installed.

## What it must never become

Keep media and computer names out of the mailbox. Never log pairing data.
