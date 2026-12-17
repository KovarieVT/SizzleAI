// Sizzle server: joining, signing in, your own account, 18+ verification requests, personas, uploads, reports.
import fs from 'node:fs';
import path from 'node:path';
import { newId } from './db.js';
import { HttpError, bad, clip } from './core.js';
import { readBody } from './http.js';

const SKINS = ['sizzle', 'midnight', 'daylight'];
const HEATS = ['suggestive', 'steamy', 'explicit'];
export const REASONS = { minor: 'Involves someone under 18', real: 'Based on a real person', mislabeled: 'Mature content not marked 18+', hate: 'Hateful or harassing', other: 'Something else' };

export function mountAccount({ router, core, q, tx, cfg, allow }) {
  const s = () => core.settings();
  const sitePayload = () => {
    const st = s();
    return {
      name: st.site.name, version: cfg.version, needsOwner: core.userCount() === 0, setupKey: !!cfg.setupKey, signups: st.site.signups,
      aiReady: !!(st.chat.baseUrl && st.chat.model), pictures: st.image.kind !== 'off' && !!st.image.baseUrl,
      voice: st.voice.kind === 'openai' && st.voice.baseUrl ? 'service' : 'device', announcement: st.site.announcement, costs: st.costs,
    };
  };
  const personasOf = (u) => [{ id: 'me', name: u.display_name, about: u.about }, ...q.all('SELECT id, name, about FROM personas WHERE user_id = ? ORDER BY id', u.id)];
  const session = (u) => ({ me: core.selfUser(u), personas: personasOf(u), site: sitePayload() });

  router.on('GET', '/site', () => sitePayload(), { public: true });
  // What the website asks first: the site's basics, plus who you are if you are signed in.
  router.on('GET', '/session', ({ user }) => (user ? session(user) : { me: null, site: sitePayload() }), { public: true });

  // A browser that has just said "under 18" cannot simply try again with another year.
  const YOUNG = 'szy';
  const saidYoung = (req) => String(req.headers.cookie || '').split(';').some((c) => c.trim() === YOUNG + '=1');

  router.on('POST', '/auth/register', ({ req, res, body, ip, local, setCookie }) => {
    if (!allow('try:' + ip, 40, 3600000)) throw new HttpError(429, 'Too many tries from here. Try again later.');
    if (saidYoung(req)) throw new HttpError(403, 'Sizzle is only for people who are 18 or older.', 'too_young');
    const first = core.userCount() === 0;
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(username)) throw bad('Pick a username of 3 to 20 letters, numbers, dots, dashes or underscores.');
    if (password.length < 8 || password.length > 200) throw bad('Use a password of at least 8 characters.');
    const age = core.ageOf(body.birthdate);
    if (age < 0 || age > 120) throw bad('Enter your date of birth.');
    if (age < 18) {
      res.setHeader('Set-Cookie', `${YOUNG}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`);
      throw new HttpError(403, 'Sizzle is only for people who are 18 or older.', 'too_young');
    }
    if (!body.agree) throw bad('Tick the box to confirm you are 18 or older and accept the rules.');
    if (first) {
      if (cfg.setupKey ? String(body.setupKey || '') !== cfg.setupKey : !local) {
        throw new HttpError(403, cfg.setupKey ? 'That setup key is not right.' : 'The first account has to be made on the computer that runs Sizzle, or with a setup key.', 'setup');
      }
    } else {
      const mode = s().site.signups;
      if (mode === 'closed') throw new HttpError(403, 'Sign-ups are closed right now.', 'closed');
      if (mode === 'invite' && (!s().site.inviteCode || String(body.invite || '').trim().toLowerCase() !== s().site.inviteCode.toLowerCase())) {
        throw new HttpError(403, 'You need a valid invite code to join.', 'invite');
      }
    }
    if (core.getUserByName(username)) throw new HttpError(409, 'That username is taken.');
    if (!allow('reg:' + ip, 8, 3600000)) throw new HttpError(429, 'Too many new accounts from here. Try again later.');
    const { salt, hash } = core.hashPassword(password);
    const id = newId();
    tx(() => {
      // The owner runs the site and vouches for their own age. Everyone else waits for an admin.
      q.run('INSERT INTO users (id, username, display_name, pass_hash, pass_salt, role, birthdate, age_status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id, username, username, hash, salt, first ? 'owner' : 'member', body.birthdate, first ? 'verified' : 'none', core.now());
      if (s().welcome.sparks > 0) core.grant(id, s().welcome.sparks, 'Welcome Sparks');
      if (first) core.audit(null, 'Owner account created', username);
    });
    setCookie(core.createSession(id));
    return session(core.getUser(id));
  }, { public: true });

  router.on('POST', '/auth/login', ({ body, ip, setCookie }) => {
    const name = String(body.username || '').trim();
    if (!allow('login:' + ip, 30, 600000) || !allow('login:' + name.toLowerCase(), 10, 600000)) throw new HttpError(429, 'Too many tries. Wait a few minutes.');
    const u = core.getUserByName(name);
    if (!u || !core.checkPassword(String(body.password || ''), u.pass_salt, u.pass_hash)) throw new HttpError(401, 'That username and password do not match.');
    if (u.banned) throw new HttpError(403, 'This account has been suspended.' + (u.ban_reason ? ' Reason: ' + u.ban_reason : ''), 'banned');
    setCookie(core.createSession(u.id));
    return session(u);
  }, { public: true });

  router.on('POST', '/auth/logout', ({ token, setCookie }) => {
    if (token) core.endSession(token);
    setCookie('');
    return { ok: true };
  }, { public: true });

  router.on('GET', '/me', ({ user }) => session(user));

  router.on('PATCH', '/me', ({ user, body, setCookie }) => {
    const set = [], args = [];
    const put = (col, v) => { set.push(col + ' = ?'); args.push(v); };
    if (body.displayName !== undefined) {
      const v = clip(body.displayName, 30).trim();
      if (!v) throw bad('Your display name cannot be empty.');
      put('display_name', v);
    }
    if (body.about !== undefined) put('about', clip(body.about, 300).trim());
    if (body.skin !== undefined && SKINS.includes(body.skin)) put('skin', body.skin);
    if (body.autoRead !== undefined) put('auto_read', body.autoRead ? 1 : 0);
    if (body.heat !== undefined && HEATS.includes(body.heat)) put('heat', body.heat);
    if (body.mature !== undefined) {
      if (body.mature && user.age_status !== 'verified') throw new HttpError(403, 'Mature content opens once an admin has verified you as 18 or older.', 'locked');
      put('mature', body.mature ? 1 : 0);
    }
    if (body.newPassword !== undefined) {
      if (!core.checkPassword(String(body.password || ''), user.pass_salt, user.pass_hash)) throw new HttpError(403, 'Your current password is not right.');
      if (String(body.newPassword).length < 8 || String(body.newPassword).length > 200) throw bad('Use a new password of at least 8 characters.');
      const { salt, hash } = core.hashPassword(body.newPassword);
      put('pass_hash', hash);
      put('pass_salt', salt);
    }
    if (set.length) q.run(`UPDATE users SET ${set.join(', ')} WHERE id = ?`, ...args, user.id);
    if (body.newPassword !== undefined) {
      // A new password signs out every other device.
      core.endAllSessions(user.id);
      setCookie(core.createSession(user.id));
    }
    return session(core.getUser(user.id));
  });

  router.on('POST', '/me/delete', ({ user, body, setCookie }) => {
    if (user.role === 'owner') throw new HttpError(403, 'The owner account cannot be deleted.');
    if (!core.checkPassword(String(body.password || ''), user.pass_salt, user.pass_hash)) throw new HttpError(403, 'Your password is not right.');
    q.run('DELETE FROM users WHERE id = ?', user.id);
    setCookie('');
    return { ok: true };
  });

  // ---------------------------------------------------------------- 18+ verification (a person checks; the app only records it)
  router.on('POST', '/verification', ({ user, body }) => {
    if (user.age_status === 'verified') throw bad('You are already verified.');
    if (user.age_status === 'pending') throw bad('Your request is already waiting for an admin.');
    if (!body.agree) throw bad('Tick the box to confirm you are 18 or older.');
    if (!allow('verify:' + user.id, 3, 86400000)) throw new HttpError(429, 'You can ask again tomorrow.');
    tx(() => {
      q.run('INSERT INTO verifications (id, user_id, note, created_at) VALUES (?,?,?,?)', newId(), user.id, clip(body.note, 300).trim(), core.now());
      q.run("UPDATE users SET age_status = 'pending', age_note = '' WHERE id = ?", user.id);
    });
    return session(core.getUser(user.id));
  });

  // ---------------------------------------------------------------- personas (who you are in a chat)
  router.on('POST', '/personas', ({ user, body }) => {
    const name = clip(body.name, 30).trim();
    if (!name) throw bad('Give the persona a name.');
    if (q.get('SELECT COUNT(*) AS n FROM personas WHERE user_id = ?', user.id).n >= 20) throw bad('You can keep up to 20 personas.');
    q.run('INSERT INTO personas (id, user_id, name, about, created_at) VALUES (?,?,?,?,?)', newId(), user.id, name, clip(body.about, 300).trim(), core.now());
    return { personas: personasOf(user) };
  });
  router.on('DELETE', '/personas/:id', ({ user, params }) => {
    q.run('DELETE FROM personas WHERE id = ? AND user_id = ?', params.id, user.id);
    q.run('UPDATE chats SET persona_id = NULL WHERE user_id = ? AND persona_id = ?', user.id, params.id);
    return { personas: personasOf(user) };
  });

  // ---------------------------------------------------------------- picture uploads (character portraits)
  const KINDS = [
    { ext: '.png', type: 'image/png', is: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
    { ext: '.jpg', type: 'image/jpeg', is: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { ext: '.gif', type: 'image/gif', is: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
    { ext: '.webp', type: 'image/webp', is: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  ];
  router.on('POST', '/upload', async ({ user, req }) => {
    if (!core.canUpload(user)) throw new HttpError(403, s().site.uploads === 'off' ? 'Picture uploads are switched off here.' : 'Picture uploads open once an admin has verified you as 18+.', 'no_uploads');
    if (!allow('upload:' + user.id, 30, 3600000)) throw new HttpError(429, 'That is a lot of uploads. Try again later.');
    const buf = await readBody(req, 3 * 1024 * 1024);
    const kind = buf.length > 12 && KINDS.find((k) => k.is(buf));
    if (!kind) throw bad('Upload a PNG, JPEG, GIF or WebP picture.');
    const name = newId() + kind.ext;
    fs.writeFileSync(path.join(cfg.mediaDir, name), buf);
    return { url: '/media/' + name };
  }, { raw: true });

  // ---------------------------------------------------------------- reports from members
  router.on('POST', '/reports', ({ user, body }) => {
    if (!REASONS[body.reason]) throw bad('Pick a reason.');
    if (!allow('report:' + user.id, 20, 3600000)) throw new HttpError(429, 'You have sent a lot of reports. Try again later.');
    let label = '';
    if (body.kind === 'character') {
      const c = core.getChar(String(body.id || ''));
      if (!c || !core.canSee(c, user)) throw new HttpError(404, 'That character is not here anymore.');
      label = c.name;
      // A report that a Mature character involves a minor hides it at once, until an admin has looked. Once an
      // admin has looked and kept it, a new report waits in the queue instead, unless the character has changed since.
      const cleared = q.get("SELECT MAX(resolved_at) AS t FROM reports WHERE kind = 'character' AND target_id = ? AND reason = 'minor' AND outcome IN ('Character kept', 'Dismissed')", c.id).t;
      if (body.reason === 'minor' && c.mature && c.status === 'live' && !(cleared && cleared >= c.updated_at)) {
        q.run("UPDATE characters SET status = 'hidden' WHERE id = ?", c.id);
        core.audit(null, 'Character hidden pending review', c.name, 'Reported as involving someone under 18');
      }
    } else if (body.kind === 'message') {
      const m = q.get('SELECT m.text, m.who FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ? AND c.user_id = ?', String(body.id || ''), user.id);
      if (!m) throw new HttpError(404, 'That message is not here anymore.');
      if (m.who === 'me') throw bad('Reports are for what a character wrote.');
      label = m.text.slice(0, 400);
    } else throw bad('Unknown kind of report.');
    q.run('INSERT INTO reports (id, reporter_id, kind, target_id, label, reason, details, created_at) VALUES (?,?,?,?,?,?,?,?)',
      newId(), user.id, body.kind, String(body.id), label, body.reason, clip(body.details, 500).trim(), core.now());
    return { ok: true };
  });

  return { sitePayload, personasOf, session };
}
