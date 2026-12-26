# Feedback desk

People can report a problem or request a feature from the app without a GitHub account.
This worker holds the GitHub token they would otherwise need, and files what they wrote as
an issue on the public repository.

## What it answers

```
POST /issue   { id, kind, title, details, steps, system } -> 201 { number }
```

`id` is a random UUID the app makes for each draft. Sending the same one again answers with
the issue that already exists, so a lost reply never files anything twice.

| Status | Meaning |
| --- | --- |
| 400, 413 | The report is malformed or too long |
| 403 | A web page asked. Only the app may |
| 409 | The same report is being filed right now |
| 429 | Too many: 5 an hour from one address, or 50 a day from everyone |
| 502, 503 | GitHub refused, or there is no token |

After any of these the app keeps the text and offers a GitHub draft instead.

## Keeping a public repository tidy

Anyone can send here, so the text is treated as hostile. Markdown and HTML are escaped,
which means it shows exactly as typed. A zero-width space breaks mentions, issue references
and links, so a report cannot notify people or leave marks on other repositories.

The limits are `EACH` and `ALL` in `issue.js`. To stop taking reports, run
`npx wrangler secret delete GITHUB_TOKEN`. The app then offers the GitHub draft.

## Running it

1. On GitHub, make a [fine-grained token](https://github.com/settings/personal-access-tokens/new)
   for **only** this repository, with **Issues: Read and write** and nothing else.
2. In this folder:

```powershell
npm run login
npm run deploy
npm run token
```

`npm run token` asks for the token and stores it as a secret. Put a new one in the same way
before the old one expires.

Issues are filed as the account that made the token, and GitHub does not normally notify
you about your own activity. Use a separate account for the token to get notifications.

## Tests

`node --test workers/feedback/worker.test.mjs`, or the whole suite from the repository root.
No account, network or wrangler is needed.

## What it must never become

Never log a report or an address, and never put an address in an issue.
