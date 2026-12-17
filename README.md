# Sizzle AI

A character chat website. People browse AI characters, chat with them one-on-one or in group scenes, and make
their own. Mature (18+) content is locked behind verification by a real admin.

It is one small Node.js program with nothing to install: the server uses only what comes with Node, the data
lives in one SQLite file, and the website is plain JavaScript with no build step.

## What is in it

- **Accounts.** Sign-up is for adults only. The first account becomes the owner.
- **Characters.** Eleven starter characters, plus a maker with drawn portraits or an uploaded picture.
- **Chats.** Replies arrive word by word. Try again for another version, edit, delete, stop. Reply length and
  writing style per chat, personas, pinned memory, and automatic summaries so long stories keep their thread.
- **Group scenes.** Two to four characters in one chat. Name one to make them answer, or nudge anyone.
- **18+ approval.** A member asks, an admin checks their age their own way, and the site records who approved
  it and how. No ID photos are stored. Verified members switch Mature on themselves and pick how far it goes.
- **Sparks.** Free daily Sparks, one-time packs, gift codes the owner names and prices, plans, a history.
- **Pictures and voices.** Off until the owner connects a service. Voices fall back to the device's own.
- **Admin panel.** Approvals, reports, members, gift codes, prices, AI services, site settings, a log.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22.13 or newer.

```
node server/index.js
```

Open http://localhost:7878 and create the first account. That account is the owner.

Then go to **You › Admin panel › AI models** and connect a chat model. Any service that speaks the OpenAI chat
format works (OpenRouter, or a model running on the same machine through Ollama or LM Studio). Chats stay off
until one is connected. For Mature chats, pick a model whose provider allows adult content.

To try everything without a real AI service, start the stand-in in a second window and use its address:

```
node tools/mock-ai.mjs 7999        # address http://127.0.0.1:7999/v1, key test-key, models mock-pg and mock-mature
```

## Put it online

The site needs a server that stays on, a domain name, and HTTPS. The files here set that up with Docker:
`Dockerfile` builds Sizzle, and `docker-compose.yml` runs it behind [Caddy](https://caddyserver.com), which gets
the HTTPS certificate by itself.

On a fresh Ubuntu server, `deploy/first-boot.sh` does the whole thing: paste it into the server's
"user data" box when you create it, with your domain and a setup key of your own filled in at the top.
Point the domain's A record at the server's address. When the site answers, create the owner account and type
the setup key once.

By hand, on any machine with Docker:

```
git clone https://github.com/KovarieVT/SizzleAI && cd SizzleAI
printf 'DOMAIN=your.domain\nSIZZLE_SETUP_KEY=your-own-words\n' > .env
docker compose up -d --build
```

Settings read from the environment:

| Name | What it does |
| --- | --- |
| `PORT`, `HOST` | Where the server listens. Default `127.0.0.1:7878`. With `PORT` set it listens on every address. |
| `SIZZLE_DATA` | Folder for the database and uploaded pictures. Default `./data`. Back this folder up. |
| `SIZZLE_SETUP_KEY` | Needed to create the owner account. If the site is reachable from outside and you set none, one is made up and printed in the server's log. |
| `SIZZLE_TRUST_PROXY` | Set to `1` when Sizzle sits behind a proxy (Caddy, Cloudflare) so it sees real visitor addresses and HTTPS. |

Everything else (AI keys, prices, packs, sign-up mode) is set in the admin panel and stored in the data folder.
Keys are never sent back to the browser, and the data folder must never be put on GitHub.

## How the 18+ gate works

1. **Joining.** Sign-up asks for a date of birth and refuses anyone under 18. A browser that answered
   "under 18" cannot simply try another year.
2. **Mature content.** A Mature character or chat is sent only to an account that an admin has verified and
   that has its own Mature switch on. Everyone else is told how many Mature characters exist and nothing more.
3. **Two rules for every account, verified or not.** No sexual content involving anyone under 18 or anyone
   childlike, and none about real people. They are written into every prompt. Word checks back them up:
   Mature characters and personas must read as adults, messages and replies in Mature chats are checked for
   under-18 wording, and a member who says they are under 18 in a Mature chat loses Mature access until an
   admin has looked. An optional moderation service can be added as a second check.
4. **Everyone-rated chats stay PG.** The prompt says so, and a reply that comes back explicit is held back.
5. **Reports.** Members report characters and replies. A report that a Mature character involves a minor
   hides it at once until an admin decides.
6. **Uploads.** By default only verified accounts and admins can upload character pictures. Uploaded pictures
   are not checked automatically. Generated pictures always follow a safe-for-work brief.

These checks catch the plain cases. They do not replace admins who read the reports, and they are not legal
advice: if you open the site to the public, check the age-verification rules where you and your members live.

## Sparks and payments

- A reply, a picture and a voice reply each cost Sparks. The owner sets the prices.
- Every plan gives free Sparks each day (spent first). Packs and gift codes add Sparks that never expire.
- **Gift codes**: the owner picks the name and the amount, and can cap the total uses. Each member can use a
  code once.
- **Packs**: each pack can carry a checkout link from a payment provider. Sizzle adds `ref` (the member) and
  `pack` to the link. After a sale the provider calls `/api/hooks/credit` with the shared secret (`key`), `ref`,
  `pack` and a unique `sale` id, as JSON, a web form or in the address, and the Sparks are added once per sale.
  Sizzle never sees card details. Until a provider is connected, the owner can give Sparks by hand or with codes.
- **Plans** are switched by the owner from Members. There is no subscription billing yet.

## Tests

```
node test/api.test.mjs                      # the server, end to end, against the stand-in AI service
npm install --no-save playwright && node test/ui.walk.cjs    # the website in a real browser, with pictures
```

## Where things are

```
server/      index.js (start), main.js (wiring), http.js, db.js, core.js, safety.js (the content floor),
             prompt.js (the writing brief), ai.js (AI services), routes-*.js (the API), seed.js (starter cast)
client/      index.html, css/app.css, js/ (one file per page), assets/ (fonts, icons)
tools/       mock-ai.mjs (stand-in AI service), build-icons.mjs
test/        api.test.mjs, ui.walk.cjs
deploy/      Caddyfile, first-boot.sh
licenses/    licenses of the bundled fonts, icons and interface library
```
