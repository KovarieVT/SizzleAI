// Sizzle server: characters. Browsing, making, editing, liking.
import { newId } from './db.js';
import { HttpError, bad, clip, parse } from './core.js';
import { minorHint, isExplicit } from './safety.js';

const VOICES = ['rounded', 'buttery', 'airy', 'glassy'];

export function mountCharacters({ router, core, q, tx }) {
  const like = (s) => '%' + String(s).replace(/[\\%_]/g, (c) => '\\' + c) + '%';

  // Reads a character out of a request and applies the rules for its rating.
  function readCharacter(body, user, existing) {
    const name = clip(body.name, 40).trim();
    const persona = clip(body.persona, 3000).trim();
    const greeting = clip(body.greeting, 1200).trim();
    if (!name) throw bad('Give the character a name.');
    if (!persona) throw bad('Describe their personality and voice.');
    if (!greeting) throw bad('Write their first message.');
    const c = {
      name, persona, greeting,
      short: clip(body.short, 20).trim(), tagline: clip(body.tagline, 90).trim(), description: clip(body.description, 500).trim(),
      tags: (Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(',')).map((t) => clip(t, 20).trim()).filter((t) => t && t.toLowerCase() !== 'mature').slice(0, 5),
      mature: !!body.mature, visibility: body.visibility === 'private' ? 'private' : 'public',
      avatar: typeof body.avatar === 'string' && /^\/media\/[a-z0-9]+\.(png|jpg|gif|webp)$/.test(body.avatar) ? body.avatar : null,
      art: body.art && typeof body.art === 'object' && JSON.stringify(body.art).length < 1500 ? body.art : {},
      voice: VOICES.includes(body.voice) ? body.voice : 'rounded',
    };
    const all = [c.name, c.short, c.tagline, c.description, c.persona, c.greeting, c.tags.join(' ')].join('\n');
    if (c.mature) {
      const alreadyMature = existing && existing.mature;
      if (!core.unlocked(user) && !(alreadyMature && core.isStaff(user))) {
        throw new HttpError(403, 'Only verified 18+ accounts with Mature content switched on can make Mature characters.', 'locked');
      }
      if (!body.adult) throw bad('Confirm that this character is an adult and is not a real person.');
      const hit = minorHint(all);
      if (hit) throw bad(`Mature characters must clearly be adults. Remove "${hit}" or make this an Everyone character.`, 'floor');
    } else if (isExplicit(all)) {
      throw bad('This reads as Mature content. Mark the character Mature, which needs 18+ verification.', 'explicit');
    }
    return c;
  }
  const mine = (c, user) => c && (c.owner_id === user.id || core.isStaff(user));

  router.on('GET', '/characters', ({ user, query }) => {
    const where = [], args = [user.id];
    if (query.mine) {
      where.push('c.owner_id = ?');
      args.push(user.id);
    } else where.push("c.status = 'live'", "c.visibility = 'public'");
    if (!core.unlocked(user)) where.push('c.mature = 0');
    const text = clip(query.q, 60).trim();
    if (text) {
      where.push("(c.name LIKE ? ESCAPE '\\' OR c.tagline LIKE ? ESCAPE '\\' OR c.tags LIKE ? ESCAPE '\\')");
      args.push(like(text), like(text), like(text));
    }
    const tag = clip(query.tag, 20).trim();
    if (tag === 'Mature') where.push('c.mature = 1');
    else if (tag && tag !== 'All') {
      where.push("c.tags LIKE ? ESCAPE '\\'");
      args.push(like('"' + tag + '"'));
    }
    const rows = q.all(`SELECT ${core.CHAR_COLS}, l.user_id AS liked FROM ${core.CHAR_FROM} LEFT JOIN likes l ON l.character_id = c.id AND l.user_id = ?
      WHERE ${where.join(' AND ')} ORDER BY c.chats DESC, c.likes DESC, c.created_at ASC LIMIT 200`, ...args);
    const items = rows.map((c) => {
      const out = core.pubChar(c, user, c.liked);
      delete out.persona;
      return out;
    });
    // People who cannot open Mature characters only learn how many there are, nothing about them.
    const hiddenMature = core.unlocked(user) ? 0 : q.get("SELECT COUNT(*) AS n FROM characters WHERE status = 'live' AND visibility = 'public' AND mature = 1").n;
    return { items, hiddenMature };
  });

  router.on('GET', '/characters/:id', ({ user, params }) => {
    const c = core.getChar(params.id);
    if (!c) throw new HttpError(404, 'That character is not here anymore.');
    if (!core.canSee(c, user)) {
      if (c.mature && c.status === 'live' && c.visibility === 'public') throw new HttpError(403, 'This character is Mature. It opens for verified 18+ accounts with Mature content switched on.', 'locked');
      throw new HttpError(404, 'That character is not here anymore.');
    }
    const liked = q.get('SELECT 1 AS y FROM likes WHERE user_id = ? AND character_id = ?', user.id, c.id);
    const chat = q.get(`SELECT ch.id FROM chats ch JOIN chat_characters cc ON cc.chat_id = ch.id WHERE ch.user_id = ? AND cc.character_id = ?
      AND (SELECT COUNT(*) FROM chat_characters x WHERE x.chat_id = ch.id) = 1 ORDER BY ch.updated_at DESC LIMIT 1`, user.id, c.id);
    return { character: { ...core.pubChar(c, user, liked), chatId: chat ? chat.id : null } };
  });

  router.on('POST', '/characters', ({ user, body }) => {
    if (q.get('SELECT COUNT(*) AS n FROM characters WHERE owner_id = ?', user.id).n >= 200) throw bad('You can keep up to 200 characters.');
    const c = readCharacter(body, user, null);
    const id = newId();
    q.run(`INSERT INTO characters (id, owner_id, name, short, tagline, description, persona, greeting, tags, mature, visibility, avatar, art, voice, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, user.id, c.name, c.short, c.tagline, c.description, c.persona, c.greeting, JSON.stringify(c.tags),
      c.mature, c.visibility, c.avatar, JSON.stringify(c.art), c.voice, core.now(), core.now());
    return { character: core.pubChar(core.getChar(id), user) };
  });

  router.on('PATCH', '/characters/:id', ({ user, params, body }) => {
    const old = core.getChar(params.id);
    if (!mine(old, user)) throw new HttpError(404, 'That character is not yours to change.');
    const c = readCharacter(body, user, old);
    q.run(`UPDATE characters SET name = ?, short = ?, tagline = ?, description = ?, persona = ?, greeting = ?, tags = ?, mature = ?, visibility = ?, avatar = ?, art = ?, voice = ?, updated_at = ? WHERE id = ?`,
      c.name, c.short, c.tagline, c.description, c.persona, c.greeting, JSON.stringify(c.tags), c.mature, c.visibility, c.avatar, JSON.stringify(c.art), c.voice, core.now(), old.id);
    if (old.owner_id !== user.id) core.audit(user, 'Character edited by staff', old.name);
    return { character: core.pubChar(core.getChar(old.id), user) };
  });

  router.on('DELETE', '/characters/:id', ({ user, params }) => {
    const old = core.getChar(params.id);
    if (!mine(old, user)) throw new HttpError(404, 'That character is not yours to delete.');
    q.run('DELETE FROM characters WHERE id = ?', old.id);
    if (old.owner_id !== user.id) core.audit(user, 'Character removed', old.name);
    return { ok: true };
  });

  router.on('POST', '/characters/:id/like', ({ user, params }) => {
    const c = core.getChar(params.id);
    if (!c || !core.canSee(c, user)) throw new HttpError(404, 'That character is not here anymore.');
    const has = q.get('SELECT 1 AS y FROM likes WHERE user_id = ? AND character_id = ?', user.id, c.id);
    tx(() => {
      if (has) q.run('DELETE FROM likes WHERE user_id = ? AND character_id = ?', user.id, c.id);
      else q.run('INSERT INTO likes (user_id, character_id) VALUES (?, ?)', user.id, c.id);
      q.run('UPDATE characters SET likes = (SELECT COUNT(*) FROM likes WHERE character_id = ?) WHERE id = ?', c.id, c.id);
    });
    return { liked: !has, likes: core.getChar(c.id).likes };
  });

  return { parse };
}
