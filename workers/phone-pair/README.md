# Pairing mailbox

A phone and one computer have to agree on a WebRTC connection before the picture can go
straight across the Wi-Fi. Neither can reach the other until they have, so this holds two
short-lived blobs for them. It has no key for either one. The video never comes near it.

Plan: `Plans/Recording/Studio-phone.md` in the private workspace.

## What it answers

```
PUT  /r/:room/:slot   the offer, then the answer. Written once, 4 KB, two minutes
GET  /r/:room/:slot   held open until the other side writes, or 25 seconds
POST /code            { room, key } -> { code }, only when somebody cannot scan
GET  /c/:code         { room, key }
```

The room and the key are made by the app. **They are never sent here**, except by someone
who asked for a six-digit code and was told on screen what that means.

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

It has no idea what MiniVidCut is. It never sees a key, a picture or a name, it keeps no
logs, and it does not grow a fifth route without the plan being rewritten first.
