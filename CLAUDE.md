# Notes for working on Sizzle AI

Sizzle is a character chat website: a zero-dependency Node.js server (`server/`), a no-build website
(`client/`, ES modules, htm with Preact from `client/js/vendor/`), and SQLite through `node:sqlite`.

## Commands

- Run: `node server/index.js` (Node 22.13+). Data goes to `./data`, which is git-ignored.
- Server tests: `node test/api.test.mjs`. They start the server in memory with `tools/mock-ai.mjs`.
- Browser walkthrough: `node test/ui.walk.cjs [folder]`. Needs Playwright (`PLAYWRIGHT=` and `CHROME=` pick
  the library and browser). It saves screenshots: look at them after changing any page.
- After using a new Lucide icon name in `client/js`: `npm install --no-save lucide-static && node tools/build-icons.mjs`.

Run both test files before every commit. Keep them passing.

## Ground rules

- No npm dependencies in `server/` or `client/`. No build step for the website.
- The content floor is not optional. Mature content is sent only to accounts that are admin-verified with
  Mature switched on (`core.unlocked`). Two rules hold for every account and stay in every prompt
  (`server/prompt.js`) and in `server/safety.js`: nothing sexual involving anyone under 18 or childlike, and
  nothing sexual about real people. Do not weaken these, and keep their tests.
- Secrets (AI keys, the payment secret) are stored in settings and never sent to the browser
  (`core.maskedSettings`). A saved key is dropped when its service address changes.
- Admins moderate; only the owner changes settings, gift codes, plans and Sparks (`owner: true` routes).
- Writing in the interface is plain and short. Sparks are "Sparks", ratings are "Everyone" and "Mature".

## How a request flows

`server/main.js` reads the `sz` cookie, checks the Origin on writes, then calls a handler registered with
`router.on(method, path, handler, opts)` where opts are `public`, `staff`, `owner`, `raw` (handler reads the
body) and `stream` (handler writes the response itself). Handlers get
`{ req, res, user, token, params, query, body, ip, local, setCookie }` and return the JSON to send, or throw
`HttpError(status, message, code)`.

Replies stream from `POST /api/chats/:id/reply` as lines of JSON: `user`, `care`, `start`, `delta`, then `end`
or `error`. `client/js/chat.js` reads them.

## The website

`client/js/store.js` holds the state (`S`), the API helpers, the router (`go`, `parseRoute`) and the sheet
registry (`SHEETS`). Each page file exports its view and registers its sheets. `main.js` is the frame.
Styles are in `client/css/app.css` with three skins (`sizzle`, `midnight`, `daylight`).
