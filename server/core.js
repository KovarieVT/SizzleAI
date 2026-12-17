// Sizzle server: shared logic. Settings, accounts and sessions, the Sparks wallet, the admin log, and the
// shapes of what the API sends to the browser.
import crypto from 'node:crypto';
import { newId } from './db.js';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const bad = (message, code) => new HttpError(400, message, code);
export const parse = (s, fallback) => {
  try {
    const v = JSON.parse(s);
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
};
export const clip = (v, max) => String(v === undefined || v === null ? '' : v).slice(0, max);
export const nick = (c) => (c && (c.short || String(c.name).split(' ')[0])) || 'Someone';

export const DEFAULTS = {
  site: {
    name: 'Sizzle AI',
    signups: 'open', // open | invite | closed
    inviteCode: '',
    announcement: '',
    uploads: 'verified', // who may upload character pictures: verified | everyone | off (admins always can)
    care: 'If you are thinking about hurting yourself, you deserve real support. In the US and Canada you can call or text 988 at any time. Anywhere else, please reach out to a local crisis line or someone you trust.',
  },
  // Any service that speaks the OpenAI chat format works here: OpenRouter, a model on your own PC, and so on.
  chat: { baseUrl: '', apiKey: '', model: '', matureModel: '', temperature: 0.9, maxTokens: 500, contextTokens: 6000 },
  image: { kind: 'off', baseUrl: '', apiKey: '', model: '', size: '768x1024' }, // off | openai | a1111
  voice: { kind: 'device', baseUrl: '', apiKey: '', model: '' }, // device | openai
  moderation: { baseUrl: '', apiKey: '', model: '' },
  costs: { message: 1, image: 10, voice: 2 },
  welcome: { sparks: 120 },
  tiers: [
    { id: 'free', name: 'Free', daily: 60, perks: ['60 Sparks every day', 'All public characters'] },
    { id: 'plus', name: 'Sizzle+', daily: 400, perks: ['400 Sparks every day', 'Voice replies', 'Longer memory'] },
    { id: 'inferno', name: 'Inferno', daily: 2000, perks: ['2,000 Sparks every day', 'Pictures in chat', 'First in line when busy'] },
  ],
  packs: [
    { id: 'k1', sparks: 100, price: '$1', url: '' },
    { id: 'k2', sparks: 550, price: '$5', url: '' },
    { id: 'k3', sparks: 1200, price: '$10', url: '' },
    { id: 'k4', sparks: 2600, price: '$20', url: '' },
  ],
  payments: { secret: '' },
};
const SECRET_KEYS = { chat: ['apiKey'], image: ['apiKey'], voice: ['apiKey'], moderation: ['apiKey'], payments: ['secret'] };

export function createCore({ q, tx }) {
  const now = () => Date.now();
  const today = () => new Date().toISOString().slice(0, 10);

  // ---------------------------------------------------------------- settings
  let cached = null;
  const settings = () => {
    if (!cached) {
      cached = structuredClone(DEFAULTS);
      for (const r of q.all('SELECT key, value FROM settings')) {
        if (!(r.key in DEFAULTS)) continue;
        const v = parse(r.value, undefined);
        if (v === undefined) continue;
        cached[r.key] = Array.isArray(DEFAULTS[r.key]) ? v : { ...DEFAULTS[r.key], ...v };
      }
    }
    return cached;
  };
  const setSetting = (key, value) => {
    q.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
    cached = null;
  };
  // What an admin sees: every setting, with keys and secrets replaced by "is one saved?".
  const maskedSettings = () => {
    const s = structuredClone(settings());
    for (const [group, keys] of Object.entries(SECRET_KEYS)) for (const k of keys) {
      s[group][k + 'Set'] = !!s[group][k];
      s[group][k] = '';
    }
    return s;
  };

  // ---------------------------------------------------------------- accounts
  const getUser = (id) => q.get('SELECT * FROM users WHERE id = ?', id);
  const getUserByName = (name) => q.get('SELECT * FROM users WHERE username = ?', String(name || '').trim());
  const userCount = () => q.get('SELECT COUNT(*) AS n FROM users').n;
  const ageOf = (birthdate) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthdate || ''));
    if (!m) return -1;
    const b = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (b.getUTCFullYear() !== +m[1] || b.getUTCMonth() !== +m[2] - 1 || b.getUTCDate() !== +m[3]) return -1;
    const n = new Date();
    let a = n.getUTCFullYear() - b.getUTCFullYear();
    if (n.getUTCMonth() < b.getUTCMonth() || (n.getUTCMonth() === b.getUTCMonth() && n.getUTCDate() < b.getUTCDate())) a--;
    return a;
  };
  const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(String(pw), salt, 64).toString('hex') });
  const checkPassword = (pw, salt, hash) => {
    const a = Buffer.from(hashPassword(pw, salt).hash, 'hex'), b = Buffer.from(String(hash), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
  const createSession = (userId) => {
    const token = crypto.randomBytes(32).toString('base64url');
    q.run('INSERT INTO sessions (token_hash, user_id, created_at, seen_at) VALUES (?,?,?,?)', tokenHash(token), userId, now(), now());
    return token;
  };
  const userFromToken = (token) => {
    if (!token) return null;
    const s = q.get('SELECT user_id, seen_at FROM sessions WHERE token_hash = ?', tokenHash(token));
    if (!s) return null;
    if (now() - s.seen_at > 6e5) {
      q.run('UPDATE sessions SET seen_at = ? WHERE token_hash = ?', now(), tokenHash(token));
      q.run('UPDATE users SET seen_at = ? WHERE id = ?', now(), s.user_id);
    }
    return getUser(s.user_id);
  };
  const endSession = (token) => q.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));
  const endAllSessions = (userId) => q.run('DELETE FROM sessions WHERE user_id = ?', userId);

  const isStaff = (u) => !!u && (u.role === 'owner' || u.role === 'admin');
  // Mature content opens only for an account an admin has verified, and only while its own switch is on.
  const unlocked = (u) => !!u && u.age_status === 'verified' && !!u.mature;
  const tierOf = (u) => settings().tiers.find((t) => t.id === u.tier) || settings().tiers[0];
  const dailyLeft = (u) => Math.max(0, tierOf(u).daily - (u.daily_day === today() ? u.daily_used : 0));
  const canUpload = (u) => isStaff(u) || settings().site.uploads === 'everyone' || (settings().site.uploads === 'verified' && u.age_status === 'verified');
  const selfUser = (u) => ({
    id: u.id, username: u.username, displayName: u.display_name, about: u.about, role: u.role, staff: isStaff(u),
    age: u.age_status, ageNote: u.age_note, mature: unlocked(u), heat: u.heat, unlocked: unlocked(u),
    sparks: u.sparks, daily: dailyLeft(u), dailySize: tierOf(u).daily, tier: tierOf(u).id, tierName: tierOf(u).name,
    skin: u.skin, autoRead: !!u.auto_read, canUpload: canUpload(u),
  });

  // ---------------------------------------------------------------- Sparks
  const ledger = (userId, delta, why) => q.run('INSERT INTO ledger (id, user_id, delta, why, created_at) VALUES (?,?,?,?,?)', newId(), userId, delta, clip(why, 80), now());
  // Spends from today's free Sparks first, then from the saved balance. Returns what came from where, for refunds.
  const spend = (userId, n, why) => tx(() => {
    if (!(n > 0)) return { daily: 0, saved: 0 };
    const u = getUser(userId);
    const day = today();
    const used = u.daily_day === day ? u.daily_used : 0;
    const fromDaily = Math.min(Math.max(0, tierOf(u).daily - used), n);
    const fromSaved = n - fromDaily;
    if (fromSaved > u.sparks) throw new HttpError(402, 'You are out of Sparks.', 'broke');
    q.run('UPDATE users SET daily_used = ?, daily_day = ?, sparks = sparks - ? WHERE id = ?', used + fromDaily, day, fromSaved, userId);
    ledger(userId, -n, why);
    return { daily: fromDaily, saved: fromSaved };
  });
  const refund = (userId, paid, why) => tx(() => {
    const n = (paid.daily || 0) + (paid.saved || 0);
    if (!n) return;
    const u = getUser(userId);
    const sameDay = u.daily_day === today();
    q.run('UPDATE users SET daily_used = ?, sparks = sparks + ? WHERE id = ?', sameDay ? Math.max(0, u.daily_used - paid.daily) : u.daily_used, paid.saved + (sameDay ? 0 : paid.daily), userId);
    ledger(userId, n, 'Refund: ' + why);
  });
  const grant = (userId, n, why) => tx(() => {
    q.run('UPDATE users SET sparks = MAX(0, sparks + ?) WHERE id = ?', n, userId);
    ledger(userId, n, why);
  });

  // ---------------------------------------------------------------- admin log
  const audit = (actor, action, target = '', details = '') =>
    q.run('INSERT INTO audit (id, actor, action, target, details, created_at) VALUES (?,?,?,?,?,?)', newId(), actor ? actor.username : 'system', action, clip(target, 120), clip(details, 300), now());

  // ---------------------------------------------------------------- characters
  const CHAR_COLS = 'c.*, u.display_name AS owner_name';
  const CHAR_FROM = 'characters c LEFT JOIN users u ON u.id = c.owner_id';
  const getChar = (id) => q.get(`SELECT ${CHAR_COLS} FROM ${CHAR_FROM} WHERE c.id = ?`, id);
  // Can this person open this character at all?
  const canSee = (c, viewer) => {
    if (!c) return false;
    if (isStaff(viewer)) return true;
    const mine = viewer && c.owner_id === viewer.id;
    if (c.status !== 'live' && !mine) return false;
    if (c.visibility === 'private' && !mine) return false;
    if (c.mature && !unlocked(viewer)) return false;
    return true;
  };
  const miniChar = (c) => ({ id: c.id, name: c.name, short: c.short, tagline: c.tagline, avatar: c.avatar || null, art: parse(c.art, {}), voice: c.voice, mature: !!c.mature });
  const pubChar = (c, viewer, liked = false) => {
    const mine = !!viewer && c.owner_id === viewer.id;
    const out = {
      ...miniChar(c), description: c.description, greeting: c.greeting, tags: parse(c.tags, []), visibility: c.visibility,
      status: c.status, chats: c.chats, likes: c.likes, liked: !!liked, by: c.owner_id ? c.owner_name || 'A member' : 'Sizzle', mine,
    };
    if (mine || isStaff(viewer)) out.persona = c.persona;
    return out;
  };

  return {
    now, today, settings, setSetting, maskedSettings, SECRET_KEYS,
    getUser, getUserByName, userCount, ageOf, hashPassword, checkPassword, createSession, userFromToken, endSession, endAllSessions,
    isStaff, unlocked, tierOf, dailyLeft, selfUser, canUpload, spend, refund, grant, ledger, audit,
    getChar, canSee, miniChar, pubChar, CHAR_COLS, CHAR_FROM,
  };
}
