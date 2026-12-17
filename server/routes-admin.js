// Sizzle server: the Sparks wallet (packs, gift codes) and everything in the admin panel.
import crypto from 'node:crypto';
import { newId } from './db.js';
import { HttpError, bad, clip, parse, DEFAULTS } from './core.js';
import { readBody } from './http.js';
import { completeChat, listModels, AiError } from './ai.js';
import { REASONS } from './routes-account.js';

export const METHODS = { id: 'Checked their photo ID on a video call (nothing saved)', known: 'I know them in person', other: 'Another way' };
const int = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
};
const cleanUrl = (v) => {
  const u = clip(v, 300).trim();
  return /^https?:\/\/\S+$/.test(u) ? u.replace(/\/+$/, '') : '';
};

export function mountWalletAndAdmin({ router, core, q, tx, allow }) {
  const s = () => core.settings();
  const fresh = (id) => core.selfUser(core.getUser(id));

  // ---------------------------------------------------------------- wallet
  const walletOf = (user) => ({
    me: core.selfUser(user), costs: s().costs,
    tiers: s().tiers.map((t) => ({ id: t.id, name: t.name, daily: t.daily, perks: t.perks })),
    packs: s().packs.map((p) => ({ id: p.id, sparks: p.sparks, price: p.price, link: !!p.url })),
    ledger: q.all('SELECT delta AS d, why, created_at AS at FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 40', user.id),
  });
  router.on('GET', '/wallet', ({ user }) => walletOf(user));

  router.on('POST', '/wallet/redeem', ({ user, body }) => {
    if (!allow('redeem:' + user.id, 20, 3600000)) throw new HttpError(429, 'Too many tries. Wait a while.');
    const name = clip(body.code, 40).trim().replace(/\s+/g, '');
    const code = name && q.get('SELECT * FROM codes WHERE code = ?', name);
    if (!code) throw bad("That code isn't valid.");
    return tx(() => {
      if (q.get('SELECT 1 AS y FROM redemptions WHERE code = ? AND user_id = ?', code.code, user.id)) throw bad('You have already used that code.');
      if (code.max_uses !== null && code.uses >= code.max_uses) throw bad('That code has been used up.');
      q.run('INSERT INTO redemptions (code, user_id, created_at) VALUES (?,?,?)', code.code, user.id, core.now());
      q.run('UPDATE codes SET uses = uses + 1 WHERE code = ?', code.code);
      core.grant(user.id, code.sparks, 'Code ' + code.code);
      return { added: code.sparks, ...walletOf(core.getUser(user.id)) };
    });
  });

  // Buying a pack hands the member to the checkout link the admin saved for it.
  router.on('POST', '/wallet/buy', ({ user, body }) => {
    const pack = s().packs.find((p) => p.id === body.pack);
    if (!pack) throw bad('That pack is not for sale anymore.');
    if (!pack.url) throw new HttpError(409, 'Card payments are not set up yet. Gift codes work in the meantime.', 'no_payments');
    const url = new URL(pack.url);
    url.searchParams.set('ref', user.id);
    url.searchParams.set('pack', pack.id);
    return { url: url.toString() };
  });

  // Your payment provider calls this after a sale, with the shared secret, to add the Sparks. Each sale counts once.
  // It reads JSON, a web form or values in the address, because providers differ in how they call back.
  const credit = async ({ req, query }) => {
    let sent = {};
    if (req.method === 'POST') {
      const raw = (await readBody(req, 64 * 1024)).toString('utf8');
      const type = String(req.headers['content-type'] || '');
      if (type.includes('json')) sent = parse(raw, {}) || {};
      else sent = Object.fromEntries(new URLSearchParams(raw));
    }
    const body = { ...query, ...(sent && typeof sent === 'object' ? sent : {}) };
    const secret = s().payments.secret;
    const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(body.key || '');
    const a = Buffer.from(given), b = Buffer.from(secret || '');
    if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'Wrong secret.');
    const user = core.getUser(String(body.user || body.ref || '')) || (body.username ? core.getUserByName(body.username) : null);
    const pack = s().packs.find((p) => p.id === body.pack);
    const sparks = pack ? pack.sparks : int(body.sparks, 1, 1000000, 0);
    const ref = clip(body.sale, 120).trim();
    if (!user || !sparks || !ref) throw bad('Send user (the ref from the checkout link) or username, pack or sparks, and a unique sale id.');
    return tx(() => {
      if (q.get('SELECT 1 AS y FROM payments WHERE ref = ?', ref)) return { ok: true, repeated: true };
      q.run('INSERT INTO payments (ref, user_id, sparks, created_at) VALUES (?,?,?,?)', ref, user.id, sparks, core.now());
      core.grant(user.id, sparks, 'Bought ' + sparks.toLocaleString('en-US') + ' Sparks');
      core.audit(null, 'Sparks purchase credited', user.username, sparks + ' Sparks, sale ' + ref);
      return { ok: true };
    });
  };
  router.on('POST', '/hooks/credit', credit, { public: true, raw: true });
  router.on('GET', '/hooks/credit', credit, { public: true });

  // ---------------------------------------------------------------- admin: overview
  router.on('GET', '/admin/overview', () => ({
    members: core.userCount(),
    waiting: q.get("SELECT COUNT(*) AS n FROM verifications WHERE status = 'pending'").n,
    reports: q.get("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'").n,
    characters: q.get('SELECT COUNT(*) AS n FROM characters').n,
    repliesToday: q.get("SELECT COUNT(*) AS n FROM messages WHERE who != 'me' AND created_at > ?", core.now() - 86400000).n,
    aiReady: !!(s().chat.baseUrl && s().chat.model),
  }), { staff: true });

  // ---------------------------------------------------------------- admin: 18+ approvals
  const pubRequest = (r) => ({
    id: r.id, userId: r.user_id, username: r.username, displayName: r.display_name, joined: r.joined, born: String(r.birthdate).slice(0, 4),
    note: r.note, status: r.status, method: r.method, reviewNote: r.review_note, reviewer: r.reviewer || '', at: r.created_at, decidedAt: r.decided_at,
  });
  const REQ = `SELECT v.*, u.username, u.display_name, u.created_at AS joined, u.birthdate, a.username AS reviewer
    FROM verifications v JOIN users u ON u.id = v.user_id LEFT JOIN users a ON a.id = v.reviewer_id`;
  router.on('GET', '/admin/verifications', () => ({
    pending: q.all(REQ + " WHERE v.status = 'pending' ORDER BY v.id").map(pubRequest),
    decided: q.all(REQ + " WHERE v.status != 'pending' ORDER BY v.decided_at DESC LIMIT 50").map(pubRequest),
    methods: METHODS,
  }), { staff: true });

  router.on('POST', '/admin/verifications/:id', ({ user, params, body }) => {
    const r = q.get("SELECT * FROM verifications WHERE id = ? AND status = 'pending'", params.id);
    if (!r) throw new HttpError(404, 'That request has already been handled.');
    const target = core.getUser(r.user_id);
    if (target.id === user.id && user.role !== 'owner') throw new HttpError(403, 'Another admin has to decide your own request.');
    if (body.decision === 'approve') {
      if (!METHODS[body.method]) throw bad('Say how you checked their age.');
      if (core.ageOf(target.birthdate) < 18) throw bad('Their date of birth says they are under 18.');
      tx(() => {
        q.run("UPDATE verifications SET status = 'approved', method = ?, review_note = ?, reviewer_id = ?, decided_at = ? WHERE id = ?", METHODS[body.method], clip(body.note, 140).trim(), user.id, core.now(), r.id);
        q.run("UPDATE users SET age_status = 'verified', age_note = '' WHERE id = ?", target.id);
        core.audit(user, 'Verified 18+', target.username, METHODS[body.method] + (body.note ? ' · ' + clip(body.note, 140) : ''));
      });
    } else if (body.decision === 'deny') {
      tx(() => {
        q.run("UPDATE verifications SET status = 'denied', review_note = ?, reviewer_id = ?, decided_at = ? WHERE id = ?", clip(body.note, 140).trim(), user.id, core.now(), r.id);
        q.run("UPDATE users SET age_status = 'denied', mature = 0, age_note = ? WHERE id = ?", clip(body.note, 140).trim(), target.id);
        core.audit(user, '18+ request turned down', target.username, clip(body.note, 140));
      });
    } else throw bad('Approve or turn down.');
    return { ok: true };
  }, { staff: true });

  // ---------------------------------------------------------------- admin: members
  const pubMember = (u) => ({
    id: u.id, username: u.username, displayName: u.display_name, role: u.role, age: u.age_status, tier: u.tier, sparks: u.sparks,
    banned: !!u.banned, banReason: u.ban_reason, joined: u.created_at, seen: u.seen_at,
  });
  router.on('GET', '/admin/members', ({ query }) => {
    const text = clip(query.q, 40).trim().replace(/[\\%_]/g, (c) => '\\' + c);
    const rows = text
      ? q.all("SELECT * FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 100", '%' + text + '%', '%' + text + '%')
      : q.all('SELECT * FROM users ORDER BY created_at DESC LIMIT 100');
    return { members: rows.map(pubMember), total: core.userCount() };
  }, { staff: true });

  router.on('PATCH', '/admin/members/:id', ({ user, params, body }) => {
    const target = core.getUser(params.id);
    if (!target) throw new HttpError(404, 'That member is not here anymore.');
    const overStaff = target.role !== 'member' && user.role !== 'owner';
    if (target.role === 'owner' && (body.role !== undefined || body.banned !== undefined || body.unverify)) throw new HttpError(403, 'The owner account cannot be changed that way.');
    tx(() => {
      if (body.role !== undefined) {
        if (user.role !== 'owner') throw new HttpError(403, 'Only the owner can make or remove admins.');
        if (!['member', 'admin'].includes(body.role)) throw bad('Unknown role.');
        if (body.role === 'admin' && target.age_status !== 'verified') throw bad('Verify them as 18+ first. Admins review Mature content.');
        q.run('UPDATE users SET role = ? WHERE id = ?', body.role, target.id);
        core.audit(user, body.role === 'admin' ? 'Made admin' : 'Removed admin', target.username);
      }
      if (body.banned !== undefined) {
        if (overStaff) throw new HttpError(403, 'Only the owner can suspend an admin.');
        if (target.id === user.id) throw bad('You cannot suspend yourself.');
        q.run('UPDATE users SET banned = ?, ban_reason = ? WHERE id = ?', body.banned ? 1 : 0, body.banned ? clip(body.reason, 140).trim() : '', target.id);
        if (body.banned) core.endAllSessions(target.id);
        core.audit(user, body.banned ? 'Suspended' : 'Suspension lifted', target.username, clip(body.reason, 140));
      }
      if (body.unverify) {
        if (overStaff) throw new HttpError(403, 'Only the owner can change an admin.');
        // Admins review Mature content, so an admin who loses verification goes back to being a member.
        q.run("UPDATE users SET age_status = 'none', mature = 0, age_note = 'An admin removed your 18+ verification.', role = CASE WHEN role = 'admin' THEN 'member' ELSE role END WHERE id = ?", target.id);
        q.run("UPDATE verifications SET status = 'revoked', decided_at = ?, reviewer_id = ? WHERE user_id = ? AND status = 'approved'", core.now(), user.id, target.id);
        core.audit(user, '18+ verification removed', target.username);
      }
      if ((body.tier !== undefined || body.grant !== undefined) && user.role !== 'owner') throw new HttpError(403, 'Only the owner can change plans or give Sparks.');
      if (body.tier !== undefined) {
        if (!s().tiers.some((t) => t.id === body.tier)) throw bad('Unknown plan.');
        q.run('UPDATE users SET tier = ? WHERE id = ?', body.tier, target.id);
        core.audit(user, 'Plan changed', target.username, body.tier);
      }
      if (body.grant !== undefined) {
        const n = int(body.grant, -1000000, 1000000, 0);
        if (!n) throw bad('Enter a whole number of Sparks.');
        core.grant(target.id, n, n > 0 ? 'Gift from the admins' : 'Adjusted by the admins');
        core.audit(user, n > 0 ? 'Sparks given' : 'Sparks taken back', target.username, String(n));
      }
    });
    return { member: pubMember(core.getUser(target.id)) };
  }, { staff: true });

  // ---------------------------------------------------------------- admin: reports
  router.on('GET', '/admin/reports', () => ({
    reports: q.all(`SELECT r.*, u.username AS reporter FROM reports r LEFT JOIN users u ON u.id = r.reporter_id WHERE r.status = 'open' ORDER BY r.id DESC LIMIT 100`)
      .map((r) => {
        const charId = r.kind === 'character' ? r.target_id : r.kind === 'message' ? (q.get('SELECT who FROM messages WHERE id = ?', r.target_id) || {}).who : null;
        const c = charId ? core.getChar(charId) : null;
        return { id: r.id, kind: r.kind, targetId: r.target_id, label: r.label, reason: r.kind === 'member' ? 'May be under 18' : REASONS[r.reason] || r.reason, details: r.details, by: r.reporter_id ? r.reporter || '' : 'Sizzle', at: r.created_at,
          charId: c ? c.id : null, charName: c ? c.name : '', state: r.kind === 'character' ? (c ? c.status : 'gone') : '' };
      }),
  }), { staff: true });

  router.on('POST', '/admin/reports/:id', ({ user, params, body }) => {
    const r = q.get("SELECT * FROM reports WHERE id = ? AND status = 'open'", params.id);
    if (!r) throw new HttpError(404, 'That report has already been handled.');
    const who = r.kind === 'message' ? (q.get('SELECT who FROM messages WHERE id = ?', r.target_id) || {}).who : null;
    const c = r.kind === 'character' ? core.getChar(r.target_id) : who ? core.getChar(who) : null;
    let outcome = 'Dismissed';
    tx(() => {
      if (body.action === 'remove' && c) {
        q.run('DELETE FROM characters WHERE id = ?', c.id);
        outcome = 'Character removed';
      } else if (body.action === 'restore' && c) {
        q.run("UPDATE characters SET status = 'live' WHERE id = ?", c.id);
        outcome = 'Character kept';
      } else if (body.action === 'dismiss') {
        if (c && r.kind === 'character' && c.status === 'hidden') q.run("UPDATE characters SET status = 'live' WHERE id = ?", c.id);
      } else throw bad('Unknown action.');
      q.run("UPDATE reports SET status = 'done', resolver_id = ?, outcome = ?, resolved_at = ? WHERE id = ?", user.id, outcome, core.now(), r.id);
      // The same decision closes any other open report about the same thing.
      if (r.kind === 'character') q.run("UPDATE reports SET status = 'done', resolver_id = ?, outcome = ?, resolved_at = ? WHERE status = 'open' AND kind = 'character' AND target_id = ?", user.id, outcome, core.now(), r.target_id);
      core.audit(user, 'Report: ' + outcome, r.label.slice(0, 80), REASONS[r.reason] || r.reason);
    });
    return { ok: true };
  }, { staff: true });

  // ---------------------------------------------------------------- admin: gift codes (your own name, your own amount)
  const pubCode = (c) => ({ code: c.code, sparks: c.sparks, maxUses: c.max_uses, uses: c.uses, at: c.created_at });
  const codes = () => q.all('SELECT * FROM codes ORDER BY created_at DESC LIMIT 200').map(pubCode);
  router.on('GET', '/admin/codes', () => ({ codes: codes() }), { owner: true });
  router.on('POST', '/admin/codes', ({ user, body }) => {
    const code = clip(body.code, 40).toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw bad('Name the code with 3 to 24 letters, numbers, dashes or underscores.');
    const sparks = int(body.sparks, 1, 1000000, 0);
    if (!sparks) throw bad('Set how many Sparks it gives: a whole number from 1 to 1,000,000.');
    const maxUses = body.maxUses === undefined || body.maxUses === null || body.maxUses === '' ? null : int(body.maxUses, 1, 1000000, 0);
    if (maxUses === 0) throw bad('The number of uses must be a whole number, or left empty for no limit.');
    if (q.get('SELECT 1 AS y FROM codes WHERE code = ?', code)) throw new HttpError(409, 'There is already a code called ' + code + '. Pick another name.');
    q.run('INSERT INTO codes (code, sparks, max_uses, created_by, created_at) VALUES (?,?,?,?,?)', code, sparks, maxUses, user.id, core.now());
    core.audit(user, 'Gift code made', code, sparks + ' Sparks' + (maxUses ? ', ' + maxUses + ' uses' : ''));
    return { codes: codes() };
  }, { owner: true });
  router.on('DELETE', '/admin/codes/:code', ({ user, params }) => {
    q.run('DELETE FROM codes WHERE code = ?', params.code);
    q.run('DELETE FROM redemptions WHERE code = ?', params.code);
    core.audit(user, 'Gift code deleted', params.code);
    return { codes: codes() };
  }, { owner: true });

  // ---------------------------------------------------------------- admin: settings
  router.on('GET', '/admin/settings', () => ({ settings: core.maskedSettings() }), { owner: true });

  // Each group is checked and saved whole. A blank key or secret means "keep the one already saved".
  // A saved key belongs to the address it was saved for. When the address changes, the key is dropped unless a new one is typed.
  const keyFor = (v, old) => (v.apiKey ? clip(v.apiKey, 300).trim() : v.clearKey || cleanUrl(v.baseUrl) !== old.baseUrl ? '' : old.apiKey);
  const readers = {
    site: (v, old) => ({
      name: clip(v.name, 40).trim() || old.name, signups: ['open', 'invite', 'closed'].includes(v.signups) ? v.signups : old.signups,
      inviteCode: clip(v.inviteCode, 40).trim(), announcement: clip(v.announcement, 200).trim(), care: clip(v.care, 500).trim() || DEFAULTS.site.care,
      uploads: ['verified', 'everyone', 'off'].includes(v.uploads) ? v.uploads : old.uploads,
    }),
    chat: (v, old) => ({
      baseUrl: cleanUrl(v.baseUrl), apiKey: keyFor(v, old),
      model: clip(v.model, 120).trim(), matureModel: clip(v.matureModel, 120).trim(),
      temperature: Math.min(2, Math.max(0, Number(v.temperature) >= 0 ? Number(v.temperature) : old.temperature)),
      maxTokens: int(v.maxTokens, 50, 4000, old.maxTokens), contextTokens: int(v.contextTokens, 1000, 200000, old.contextTokens),
    }),
    image: (v, old) => ({
      kind: ['off', 'openai', 'a1111'].includes(v.kind) ? v.kind : old.kind, baseUrl: cleanUrl(v.baseUrl),
      apiKey: keyFor(v, old), model: clip(v.model, 120).trim(),
      size: /^\d{3,4}x\d{3,4}$/.test(v.size || '') ? v.size : old.size,
    }),
    voice: (v, old) => ({
      kind: ['device', 'openai'].includes(v.kind) ? v.kind : old.kind, baseUrl: cleanUrl(v.baseUrl),
      apiKey: keyFor(v, old), model: clip(v.model, 120).trim(),
    }),
    moderation: (v, old) => ({ baseUrl: cleanUrl(v.baseUrl), apiKey: keyFor(v, old), model: clip(v.model, 120).trim() }),
    costs: (v, old) => ({ message: int(v.message, 0, 999, old.message), image: int(v.image, 0, 999, old.image), voice: int(v.voice, 0, 999, old.voice) }),
    welcome: (v, old) => ({ sparks: int(v.sparks, 0, 100000, old.sparks) }),
    tiers: (v, old) => {
      if (!Array.isArray(v) || !v.length || v.length > 6) throw bad('Keep between one and six plans.');
      const out = v.map((t, i) => ({
        id: i < old.length ? old[i].id : 't' + newId().slice(-6), name: clip(t.name, 24).trim() || 'Plan', daily: int(t.daily, 0, 1000000, 0),
        perks: (Array.isArray(t.perks) ? t.perks : String(t.perks || '').split('\n')).map((p) => clip(p, 60).trim()).filter(Boolean).slice(0, 6),
      }));
      out[0].id = 'free';
      return out;
    },
    packs: (v) => {
      if (!Array.isArray(v) || v.length > 12) throw bad('Keep up to twelve packs.');
      return v.map((p) => {
        const sparks = int(p.sparks, 1, 1000000, 0);
        if (!sparks) throw bad('Every pack needs a whole number of Sparks.');
        return { id: /^k[a-z0-9]{1,12}$/.test(p.id || '') ? p.id : 'k' + newId().slice(-6), sparks, price: clip(p.price, 12).trim() || '?', url: /^https:\/\/\S+$/.test(String(p.url || '').trim()) ? clip(p.url, 400).trim() : '' };
      });
    },
    payments: (v, old) => ({ secret: v.secret ? clip(v.secret, 200).trim() : v.clearSecret ? '' : old.secret }),
  };
  router.on('PUT', '/admin/settings', ({ user, body }) => {
    const changed = [];
    tx(() => {
      for (const [key, read] of Object.entries(readers)) {
        if (body[key] === undefined || body[key] === null) continue;
        core.setSetting(key, read(body[key], s()[key]));
        changed.push(key);
      }
    });
    if (changed.length) core.audit(user, 'Settings changed', changed.join(', '));
    return { settings: core.maskedSettings() };
  }, { owner: true });

  // Reads the models a provider offers, and tries one short reply, using the saved key unless a new one is typed.
  const probe = (body) => {
    const baseUrl = cleanUrl(body.baseUrl) || s().chat.baseUrl;
    return { baseUrl, apiKey: body.apiKey ? String(body.apiKey).trim() : baseUrl === s().chat.baseUrl ? s().chat.apiKey : '' };
  };
  router.on('POST', '/admin/ai/models', async ({ body }) => {
    const p = probe(body);
    if (!p.baseUrl) throw bad('Enter the address of the AI service first.');
    try {
      return { models: await listModels(p) };
    } catch (e) {
      throw new HttpError(502, e instanceof AiError ? e.message : 'Could not read the list of models.', 'ai');
    }
  }, { owner: true });
  router.on('POST', '/admin/ai/test', async ({ body }) => {
    const p = probe(body);
    const model = clip(body.model, 120).trim() || s().chat.model;
    if (!p.baseUrl || !model) throw bad('Enter the address and pick a model first.');
    try {
      const text = await completeChat({ ...p, model, maxTokens: 40, messages: [{ role: 'user', content: 'Say hello in one short, friendly sentence.' }] });
      if (!text) throw new AiError('The model answered with nothing.', 502);
      return { ok: true, sample: text.slice(0, 200) };
    } catch (e) {
      throw new HttpError(502, e instanceof AiError ? e.message : 'The test did not work.', 'ai');
    }
  }, { owner: true });

  router.on('GET', '/admin/log', () => ({ log: q.all('SELECT actor, action, target, details, created_at AS at FROM audit ORDER BY id DESC LIMIT 150') }), { staff: true });

  return { fresh };
}
