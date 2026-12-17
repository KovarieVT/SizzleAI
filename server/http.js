// Sizzle server: small HTTP layer (router, JSON bodies, static files, rate limiter).
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './core.js';

export class Router {
  constructor() {
    this.routes = [];
  }
  on(method, pattern, handler, opts = {}) {
    const keys = [];
    const rx = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
    this.routes.push({ method, rx, keys, handler, opts });
  }
  match(method, pathname) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.rx.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      try {
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      } catch {
        return null;
      }
      return { route: r, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'That is too large to send.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function sendJson(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
};

// Serves one file from inside `root`, never from outside it. `media` marks uploads: long cache, never rendered as a page.
export function serveFile(req, res, root, relPath, { media = false, fallback = null } = {}) {
  let file = path.normalize(path.join(root, relPath));
  if (file !== root && !file.startsWith(root + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
  let st;
  try {
    st = fs.statSync(file);
    if (st.isDirectory()) {
      file = path.join(file, 'index.html');
      st = fs.statSync(file);
    }
  } catch {
    if (fallback) return serveFile(req, res, root, fallback);
    return sendJson(res, 404, { error: 'Not found' });
  }
  const type = MIME[path.extname(file).toLowerCase()];
  const headers = { 'X-Content-Type-Options': 'nosniff', 'Content-Length': st.size };
  if (media) {
    headers['Content-Type'] = type && !/html|javascript|svg|css/.test(type) ? type : 'application/octet-stream';
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    headers['Content-Security-Policy'] = "default-src 'none'";
  } else {
    headers['Content-Type'] = type || 'application/octet-stream';
    headers['Cache-Control'] = /\.(woff2|png|ico)$/.test(file) ? 'public, max-age=604800' : 'no-cache';
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// Fixed-window rate limiter: allow(key, max, windowMs) -> boolean.
export function createLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, 60000);
  timer.unref();
  return (key, max, windowMs) => {
    const t = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < t) hits.set(key, (h = { n: 0, reset: t + windowMs }));
    h.n++;
    return h.n <= max;
  };
}
