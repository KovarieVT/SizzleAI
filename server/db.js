// Sizzle server: storage. SQLite through Node's built-in driver, so there is nothing extra to install.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL, pass_salt TEXT NOT NULL, about TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',
  birthdate TEXT NOT NULL,
  age_status TEXT NOT NULL DEFAULT 'none', age_note TEXT NOT NULL DEFAULT '',
  mature INTEGER NOT NULL DEFAULT 0, heat TEXT NOT NULL DEFAULT 'explicit',
  sparks INTEGER NOT NULL DEFAULT 0, tier TEXT NOT NULL DEFAULT 'free',
  daily_used INTEGER NOT NULL DEFAULT 0, daily_day TEXT NOT NULL DEFAULT '',
  banned INTEGER NOT NULL DEFAULT 0, ban_reason TEXT NOT NULL DEFAULT '',
  skin TEXT NOT NULL DEFAULT 'sizzle', auto_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS verifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', method TEXT NOT NULL DEFAULT '', review_note TEXT NOT NULL DEFAULT '',
  reviewer_id TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY, owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, short TEXT NOT NULL DEFAULT '', tagline TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '', greeting TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  mature INTEGER NOT NULL DEFAULT 0, visibility TEXT NOT NULL DEFAULT 'public',
  avatar TEXT, art TEXT NOT NULL DEFAULT '{}', voice TEXT NOT NULL DEFAULT 'rounded',
  status TEXT NOT NULL DEFAULT 'live', chats INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS likes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE, PRIMARY KEY (user_id, character_id)
);
CREATE TABLE IF NOT EXISTS personas (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL DEFAULT '',
  persona_id TEXT, notes TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', summary_upto TEXT NOT NULL DEFAULT '',
  len TEXT NOT NULL DEFAULT 'medium', style TEXT NOT NULL DEFAULT 'story', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chats_user ON chats(user_id, updated_at);
CREATE TABLE IF NOT EXISTS chat_characters (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, character_id TEXT NOT NULL,
  position INTEGER NOT NULL, PRIMARY KEY (chat_id, character_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, who TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '', alts TEXT, alt_index INTEGER NOT NULL DEFAULT 0, image TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, reporter_id TEXT, kind TEXT NOT NULL, target_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
  resolver_id TEXT, outcome TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS codes (
  code TEXT PRIMARY KEY COLLATE NOCASE, sparks INTEGER NOT NULL, max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS redemptions (
  code TEXT NOT NULL COLLATE NOCASE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (code, user_id)
);
CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL, why TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_id, id);
CREATE TABLE IF NOT EXISTS payments (ref TEXT PRIMARY KEY, user_id TEXT NOT NULL, sparks INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL DEFAULT '', action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
`;

// Ids sort in the order they were made, so "ORDER BY id" is "oldest first".
let lastT = 0, seq = 0;
export function newId() {
  const t = Date.now();
  if (t === lastT) seq++;
  else { lastT = t; seq = 0; }
  return t.toString(36).padStart(9, '0') + seq.toString(36).padStart(3, '0') + crypto.randomBytes(3).toString('hex');
}

export function openDb(dir) {
  const memory = dir === ':memory:';
  if (!memory) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(memory ? ':memory:' : path.join(dir, 'sizzle.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
  db.exec(SCHEMA);
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const fix = (a) => a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const q = {
    get: (sql, ...a) => stmt(sql).get(...fix(a)),
    all: (sql, ...a) => stmt(sql).all(...fix(a)),
    run: (sql, ...a) => stmt(sql).run(...fix(a)),
  };
  let depth = 0;
  const tx = (fn) => {
    if (depth) return fn();
    depth++;
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      depth--;
    }
  };
  return { db, q, tx };
}
