// Sizzle server: wires storage, the API and the website files onto one HTTP server.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createCore, HttpError } from './core.js';
import { Router, readBody, sendJson, serveFile, createLimiter } from './http.js';
import { mountAccount } from './routes-account.js';
import { mountCharacters } from './routes-characters.js';
import { mountChats } from './routes-chats.js';
import { mountWalletAndAdmin } from './routes-admin.js';
import { seedCharacters } from './seed.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
const COOKIE = 'sz';
const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export function createSizzleServer({ dataDir, clientDir = path.join(here, '..', 'client'), quiet = false, setupKey = '', trustProxy = false } = {}) {
  const memory = dataDir === ':memory:';
  const mediaDir = path.resolve(memory ? fs.mkdtempSync(path.join(os.tmpdir(), 'sizzle-media-')) : path.join(dataDir, 'media'));
  fs.mkdirSync(mediaDir, { recursive: true });
  const cfg = { version: pkg.version, mediaDir, setupKey: String(setupKey || ''), trustProxy: !!trustProxy };
  const { db, q, tx } = openDb(memory ? ':memory:' : path.resolve(dataDir));
  const core = createCore({ q, tx });
  const router = new Router();
  const ctx = { router, core, q, tx, cfg, allow: createLimiter() };
  mountAccount(ctx);
  mountCharacters(ctx);
  mountChats(ctx);
  mountWalletAndAdmin(ctx);
  seedCharacters({ q, core });
  // Daily tidy-up: sign-ins nobody has used for 60 days, and uploaded or generated pictures nothing points to
  // anymore (a deleted character or account, a replaced portrait). Pictures get a day's grace first.
  const sweep = () => {
    q.run('DELETE FROM sessions WHERE seen_at < ?', Date.now() - 60 * 86400000);
    try {
      const used = new Set([...q.all('SELECT avatar AS f FROM characters WHERE avatar IS NOT NULL'), ...q.all('SELECT image AS f FROM messages WHERE image IS NOT NULL')].map((r) => path.basename(r.f)));
      for (const name of fs.readdirSync(mediaDir)) {
        const file = path.join(mediaDir, name);
        if (!used.has(name) && Date.now() - fs.statSync(file).mtimeMs > 86400000) fs.unlinkSync(file);
      }
    } catch (e) {
      console.error('[sizzle] tidy-up failed:', e.message);
    }
  };
  sweep();
  const sweeper = setInterval(sweep, 86400000);
  sweeper.unref();
  const client = clientDir && fs.existsSync(clientDir) ? path.resolve(clientDir) : null;

  const cookieOf = (req) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return '';
  };
  const forwarded = (req) => !!(req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['cf-connecting-ip']);
  // Behind a proxy the visitor's address is what the proxy reports: Cloudflare's own header, or the entry the
  // nearest proxy added to X-Forwarded-For (the last one, which a visitor cannot forge).
  const ipOf = (req) => (cfg.trustProxy && (String(req.headers['cf-connecting-ip'] || '').trim() || String(req.headers['x-forwarded-for'] || '').split(',').pop().trim())) || req.socket.remoteAddress || '';
  const isLocal = (req) => !forwarded(req) && /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '');
  const isSecure = (req) => !!req.socket.encrypted || (cfg.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');

  async function api(req, res, url) {
    const m = router.match(req.method, url.pathname.slice(4));
    if (!m) return sendJson(res, 404, { error: 'Not found' });
    if (m.methodNotAllowed) return sendJson(res, 405, { error: 'Method not allowed' });
    const opts = m.route.opts;
    const write = req.method !== 'GET' && req.method !== 'HEAD';
    if (write && req.headers.origin) {
      // A page on another site must not be able to act as a signed-in member.
      let host = '';
      try {
        host = new URL(req.headers.origin).host;
      } catch {}
      const mine = [req.headers.host, cfg.trustProxy && req.headers['x-forwarded-host']].filter(Boolean);
      if (!mine.includes(host)) return sendJson(res, 403, { error: 'That request came from another site.' });
    }
    const token = cookieOf(req);
    let user = token ? core.userFromToken(token) : null;
    if (user && user.banned) {
      core.endAllSessions(user.id);
      user = null;
    }
    if (!opts.public && !user) return sendJson(res, 401, { error: 'Sign in first.', code: 'signin' });
    if (opts.staff && !core.isStaff(user)) return sendJson(res, 403, { error: 'Only admins can do that.' });
    if (opts.owner && user.role !== 'owner') return sendJson(res, 403, { error: 'Only the owner can do that.' });
    let body = {};
    if (write && !opts.raw) {
      const type = String(req.headers['content-type'] || '');
      const buf = await readBody(req, 256 * 1024);
      if (buf.length) {
        if (!type.includes('application/json')) return sendJson(res, 415, { error: 'Send JSON.' });
        try {
          body = JSON.parse(buf.toString('utf8'));
        } catch {
          return sendJson(res, 400, { error: 'That was not valid JSON.' });
        }
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    }
    const setCookie = (value) => res.setHeader('Set-Cookie',
      `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? 60 * 86400 : 0}${isSecure(req) ? '; Secure' : ''}`);
    const out = await m.route.handler({ req, res, user, token, params: m.params, query: Object.fromEntries(url.searchParams), body, ip: ipOf(req), local: isLocal(req), setCookie });
    if (opts.stream) return;
    sendJson(res, 200, out === undefined ? { ok: true } : out);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('X-Frame-Options', 'DENY');
      if (isSecure(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
      if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true, version: pkg.version });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
      let p;
      try {
        p = decodeURIComponent(url.pathname);
      } catch {
        return sendJson(res, 400, { error: 'Bad path' });
      }
      if (p.startsWith('/media/')) return serveFile(req, res, mediaDir, p.slice(7), { media: true });
      if (!client) return sendJson(res, 404, { error: 'Not found' });
      res.setHeader('Content-Security-Policy', CSP);
      // Anything that is not a real file is a page inside the app.
      return serveFile(req, res, client, p === '/' ? 'index.html' : p.slice(1), { fallback: path.extname(p) ? null : 'index.html' });
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message, code: e.code });
      console.error('[sizzle]', e);
      sendJson(res, 500, { error: 'Something went wrong on the server.' });
    }
  });

  return {
    server, core, q, cfg, sweep,
    listen: (port, host) =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          if (!quiet) console.log(`Sizzle AI ${pkg.version} is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}`);
          resolve(server.address().port);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        clearInterval(sweeper);
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

export function startFromCli(argv) {
  const arg = (name, fallback) => {
    const i = argv.indexOf('--' + name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const env = process.env;
  const port = Number(arg('port', env.PORT || 7878));
  // On a host that hands us a PORT we must listen on every address; on your own PC we stay private by default.
  const host = arg('host', env.HOST || (env.PORT ? '0.0.0.0' : '127.0.0.1'));
  const open = !/^(127\.|localhost$|::1$)/.test(host);
  const app = createSizzleServer({
    dataDir: arg('data', env.SIZZLE_DATA || path.join(here, '..', 'data')),
    // Reachable from outside with no key chosen: make one, so a stranger cannot claim the owner account first.
    setupKey: env.SIZZLE_SETUP_KEY || (open ? crypto.randomBytes(9).toString('base64url') : ''),
    trustProxy: /^(1|true|yes)$/i.test(env.SIZZLE_TRUST_PROXY || ''),
  });
  if (app.core.userCount() === 0 && app.cfg.setupKey && !env.SIZZLE_SETUP_KEY) console.log('No owner account yet. To create it, open the site and use this setup key: ' + app.cfg.setupKey);
  app.listen(port, host).catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is Sizzle already running?` : e);
    process.exit(1);
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
