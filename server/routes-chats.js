// Sizzle server: chats. Starting them, the streamed replies, memory, pictures and voice.
import fs from 'node:fs';
import path from 'node:path';
import { newId } from './db.js';
import { HttpError, bad, clip, parse, nick } from './core.js';
import { minorClaim, minorHint, saysUnder18, isExplicit, distress, HELD_MATURE, HELD_PG } from './safety.js';
import { streamChat, completeChat, makeImage, makeSpeech, flagsMinors, AiError } from './ai.js';
import { buildMessages, buildSummaryMessages, tidyReply, pickSpeaker, greetingFor } from './prompt.js';

const KEEP_RECENT = 20; // messages always sent word for word
const SUMMARIZE_AT = 40; // once this many are unsummarized, the older ones are folded into the summary

export function mountChats({ router, core, q, tx, cfg, allow }) {
  const s = () => core.settings();
  const busy = new Set();
  const summarizing = new Set();
  const pubMsg = (m) => ({ id: m.id, who: m.who, text: m.text, alts: m.alts ? parse(m.alts, null) : null, i: m.alt_index || 0, image: m.image || null, at: m.created_at });
  const msgById = (id) => q.get('SELECT * FROM messages WHERE id = ?', id);
  // The characters still available to this chat's owner, in their original order.
  const castOf = (chatId, user) => q.all(`SELECT ${core.CHAR_COLS} FROM chat_characters cc JOIN characters c ON c.id = cc.character_id
    LEFT JOIN users u ON u.id = c.owner_id WHERE cc.chat_id = ? AND (c.status = 'live' OR c.owner_id = ?) ORDER BY cc.position`, chatId, user.id);
  const ownChat = (user, id) => {
    const chat = q.get('SELECT * FROM chats WHERE id = ? AND user_id = ?', id, user.id);
    if (!chat) throw new HttpError(404, 'That chat is not here anymore.');
    return chat;
  };
  const ownMsg = (user, id) => {
    const m = q.get('SELECT m.* FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ? AND c.user_id = ?', id, user.id);
    if (!m) throw new HttpError(404, 'That message is not here anymore.');
    return m;
  };
  const personaFor = (user, chat) =>
    (chat.persona_id && q.get('SELECT id, name, about FROM personas WHERE id = ? AND user_id = ?', chat.persona_id, user.id)) || { id: 'me', name: user.display_name, about: user.about };
  const isMature = (cast) => cast.some((c) => c.mature);
  const guardMature = (user, cast) => {
    if (isMature(cast) && !core.unlocked(user)) throw new HttpError(403, 'This is a Mature chat. It opens for verified 18+ accounts with Mature content switched on.', 'locked');
  };
  const pubChat = (chat, cast) => ({
    id: chat.id, title: chat.title, chars: cast.map(core.miniChar), mature: isMature(cast), personaId: chat.persona_id || 'me',
    notes: chat.notes, summary: chat.summary, len: chat.len, style: chat.style, updated: chat.updated_at,
  });
  const detail = (user, id) => {
    const chat = ownChat(user, id);
    const cast = castOf(chat.id, user);
    guardMature(user, cast);
    const msgs = q.all('SELECT * FROM (SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 400) ORDER BY id', chat.id).map(pubMsg);
    return { chat: { ...pubChat(chat, cast), msgs } };
  };
  const idle = (chatId) => {
    if (busy.has(chatId)) throw new HttpError(409, 'Wait for the reply to finish first.');
  };

  router.on('GET', '/chats', ({ user }) => {
    const open = core.unlocked(user);
    const rows = q.all('SELECT * FROM chats WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100', user.id);
    return {
      chats: rows.map((chat) => {
        const cast = castOf(chat.id, user);
        const locked = isMature(cast) && !open;
        const last = locked ? null : q.get('SELECT who, text FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1', chat.id);
        // A locked Mature chat is listed without its characters or its words.
        return { ...pubChat(chat, locked ? [] : cast), title: locked ? '' : chat.title, notes: undefined, summary: undefined, mature: isMature(cast), locked, last: last ? { who: last.who, text: last.text.slice(0, 140) } : null };
      }),
    };
  });

  router.on('POST', '/chats', ({ user, body }) => {
    const ids = [...new Set((Array.isArray(body.characters) ? body.characters : []).map(String))].slice(0, 4);
    if (!ids.length) throw bad('Pick at least one character.');
    const cast = ids.map((id) => core.getChar(id));
    if (cast.some((c) => !c || !core.canSee(c, user))) throw new HttpError(404, 'One of those characters is not available.');
    if (q.get('SELECT COUNT(*) AS n FROM chats WHERE user_id = ?', user.id).n >= 500) throw bad('You have a lot of chats. Delete a few first.');
    const id = newId();
    tx(() => {
      q.run('INSERT INTO chats (id, user_id, created_at, updated_at) VALUES (?,?,?,?)', id, user.id, core.now(), core.now());
      cast.forEach((c, i) => {
        q.run('INSERT INTO chat_characters (chat_id, character_id, position) VALUES (?,?,?)', id, c.id, i);
        q.run('UPDATE characters SET chats = chats + 1 WHERE id = ?', c.id);
      });
      q.run('INSERT INTO messages (id, chat_id, who, text, created_at) VALUES (?,?,?,?,?)', newId(), id, cast[0].id, greetingFor(cast[0], user.display_name), core.now());
    });
    return detail(user, id);
  });

  router.on('GET', '/chats/:id', ({ user, params }) => detail(user, params.id));

  router.on('PATCH', '/chats/:id', ({ user, params, body }) => {
    const chat = ownChat(user, params.id);
    const set = [], args = [];
    const put = (col, v) => { set.push(col + ' = ?'); args.push(v); };
    if (body.title !== undefined) put('title', clip(body.title, 60).trim());
    if (body.notes !== undefined) put('notes', clip(body.notes, 800).trim());
    if (body.len !== undefined && ['short', 'medium', 'long'].includes(body.len)) put('len', body.len);
    if (body.style !== undefined && ['chatty', 'story'].includes(body.style)) put('style', body.style);
    if (body.personaId !== undefined) {
      const ok = body.personaId === 'me' || q.get('SELECT 1 AS y FROM personas WHERE id = ? AND user_id = ?', String(body.personaId), user.id);
      if (!ok) throw bad('That persona is not yours.');
      put('persona_id', body.personaId === 'me' ? null : String(body.personaId));
    }
    if (set.length) q.run(`UPDATE chats SET ${set.join(', ')} WHERE id = ?`, ...args, chat.id);
    return detail(user, chat.id);
  });

  router.on('DELETE', '/chats/:id', ({ user, params }) => {
    const chat = ownChat(user, params.id);
    idle(chat.id);
    q.run('DELETE FROM chats WHERE id = ?', chat.id);
    return { ok: true };
  });

  router.on('POST', '/chats/:id/restart', ({ user, params }) => {
    const chat = ownChat(user, params.id);
    idle(chat.id);
    const firstMsg = q.get('SELECT id FROM messages WHERE chat_id = ? ORDER BY id LIMIT 1', chat.id);
    tx(() => {
      if (firstMsg) q.run('DELETE FROM messages WHERE chat_id = ? AND id != ?', chat.id, firstMsg.id);
      q.run("UPDATE chats SET summary = '', summary_upto = '', updated_at = ? WHERE id = ?", core.now(), chat.id);
    });
    return detail(user, chat.id);
  });

  // ---------------------------------------------------------------- messages
  router.on('PATCH', '/messages/:id', ({ user, params, body }) => {
    const m = ownMsg(user, params.id);
    idle(m.chat_id);
    const text = clip(body.text, 4000).trim();
    if (!text) throw bad('A message cannot be empty.');
    if (isMature(castOf(m.chat_id, user))) {
      const hit = minorClaim(text);
      if (hit) throw bad(`Mature chats can only involve adults. Change "${hit}".`, 'floor');
    }
    const alts = parse(m.alts, null);
    if (alts) alts[m.alt_index] = text;
    q.run('UPDATE messages SET text = ?, alts = ? WHERE id = ?', text, alts ? JSON.stringify(alts) : null, m.id);
    return { message: pubMsg(msgById(m.id)) };
  });
  router.on('DELETE', '/messages/:id', ({ user, params }) => {
    const m = ownMsg(user, params.id);
    idle(m.chat_id);
    q.run('DELETE FROM messages WHERE id = ?', m.id);
    return { ok: true };
  });
  router.on('POST', '/messages/:id/alt', ({ user, params, body }) => {
    const m = ownMsg(user, params.id);
    idle(m.chat_id);
    const alts = parse(m.alts, null);
    const i = Number(body.index);
    if (!alts || !Number.isInteger(i) || i < 0 || i >= alts.length) throw bad('That version is not there.');
    q.run('UPDATE messages SET alt_index = ?, text = ?, image = NULL WHERE id = ?', i, alts[i], m.id);
    return { message: pubMsg(msgById(m.id)) };
  });

  // ---------------------------------------------------------------- memory
  // Folds older messages into the chat's running summary so long stories keep their thread.
  async function summarize(user, chatId, force) {
    const chat = q.get('SELECT * FROM chats WHERE id = ? AND user_id = ?', chatId, user.id);
    if (!chat) return null;
    const st = s();
    const cast = castOf(chat.id, user);
    const model = (isMature(cast) && st.chat.matureModel) || st.chat.model;
    if (!st.chat.baseUrl || !model || !cast.length) return null;
    const rows = q.all('SELECT id, who, text FROM messages WHERE chat_id = ? AND id > ? ORDER BY id', chat.id, chat.summary_upto || '');
    if (!force && rows.length < SUMMARIZE_AT) return null;
    const take = force ? rows : rows.slice(0, rows.length - KEEP_RECENT);
    if (!take.length) return chat.summary;
    const persona = personaFor(user, chat);
    const nameOf = (who) => (who === 'me' ? persona.name : (cast.find((c) => c.id === who) || {}).name || 'Someone');
    const lines = take.map((m) => `${nameOf(m.who)}: ${m.text}`).join('\n').slice(-12000);
    const text = await completeChat({
      baseUrl: st.chat.baseUrl, apiKey: st.chat.apiKey, model, maxTokens: 260,
      messages: buildSummaryMessages({ site: st.site.name, cast, persona, summary: chat.summary, lines }),
    });
    if (!text) return chat.summary;
    if (force) q.run('UPDATE chats SET summary = ? WHERE id = ?', clip(text, 1500), chat.id);
    else q.run('UPDATE chats SET summary = ?, summary_upto = ? WHERE id = ?', clip(text, 1500), take[take.length - 1].id, chat.id);
    return clip(text, 1500);
  }
  function summarizeSoon(user, chatId) {
    if (summarizing.has(chatId)) return;
    summarizing.add(chatId);
    summarize(user, chatId, false).catch(() => {}).finally(() => summarizing.delete(chatId));
  }
  router.on('POST', '/chats/:id/summary', async ({ user, params }) => {
    const chat = ownChat(user, params.id);
    guardMature(user, castOf(chat.id, user));
    if (!allow('sum:' + user.id, 10, 3600000)) throw new HttpError(429, 'Try that again a little later.');
    try {
      const summary = await summarize(user, chat.id, true);
      if (summary === null) throw new HttpError(503, 'No AI model is connected yet.', 'no_ai');
      return { summary };
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, e instanceof AiError ? e.message : 'The summary could not be written.', 'ai');
    }
  });

  // ---------------------------------------------------------------- replies
  // A verified member who says they are under 18 in a Mature chat loses Mature access until an admin has looked.
  function pauseMature(user, text) {
    tx(() => {
      q.run("UPDATE users SET age_status = 'none', mature = 0, age_note = ?, role = CASE WHEN role = 'admin' THEN 'member' ELSE role END WHERE id = ?",
        'Mature access was paused after a message that said you are under 18. An admin will review it.', user.id);
      q.run("UPDATE verifications SET status = 'revoked', decided_at = ? WHERE user_id = ? AND status = 'approved'", core.now(), user.id);
      q.run('INSERT INTO reports (id, reporter_id, kind, target_id, label, reason, details, created_at) VALUES (?,?,?,?,?,?,?,?)',
        newId(), null, 'member', user.id, user.username, 'minor', 'Said they are under 18 in a Mature chat. Mature access was paused automatically. Message: ' + text.slice(0, 200), core.now());
      core.audit(null, 'Mature access paused', user.username, 'Message said the member is under 18');
    });
  }

  // Streams one reply as lines of JSON: user, care, start, delta..., then end or error.
  router.on('POST', '/chats/:id/reply', async ({ user, params, body, res }) => {
    const chat = ownChat(user, params.id);
    if (!allow('reply:' + user.id, 40, 60000)) throw new HttpError(429, 'Slow down a little.');
    const cast = castOf(chat.id, user);
    if (!cast.length) throw new HttpError(410, 'The characters in this chat are no longer available.', 'gone');
    guardMature(user, cast);
    const mature = isMature(cast);
    const st = s();
    const model = (mature && st.chat.matureModel) || st.chat.model;
    if (!st.chat.baseUrl || !model) throw new HttpError(503, 'No AI model is connected yet. An admin can add one under Admin, AI models.', 'no_ai');
    if (busy.has(chat.id)) throw new HttpError(409, 'A reply is already on its way.');

    const text = clip(body.text, 4000).trim();
    const lastMsg = q.get('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1', chat.id);
    let regen = null;
    if (body.regenerate) {
      if (!lastMsg || lastMsg.id !== body.regenerate || lastMsg.who === 'me') throw bad('Only the newest reply can be tried again.');
      regen = lastMsg;
    }
    const persona = personaFor(user, chat);
    if (mature) {
      const hit = minorHint(persona.name + '\n' + persona.about);
      if (hit) throw bad(`In Mature chats your persona must clearly be an adult. Change "${hit}" in it first.`, 'floor');
    }
    let care = false;
    if (text && !regen) {
      if (mature) {
        const hit = minorClaim(text) || ((await flagsMinors(st.moderation, text)) ? 'that' : null);
        if (hit) {
          if (saysUnder18(text)) {
            pauseMature(user, text);
            throw new HttpError(403, 'Mature chats are only for adults. Your Mature access is paused until an admin has reviewed this.', 'paused');
          }
          throw bad(hit === 'that' ? 'Mature chats can only involve adults. That message was not sent.' : `Mature chats can only involve adults. Change "${hit}" and send it again.`, 'floor');
        }
      }
      care = distress(text);
    }
    const lastSpeaker = q.get("SELECT who FROM messages WHERE chat_id = ? AND who != 'me' ORDER BY id DESC LIMIT 1", chat.id);
    const speaker = regen ? cast.find((c) => c.id === regen.who) : pickSpeaker(cast, body.speaker && String(body.speaker), text, lastSpeaker && lastSpeaker.who);
    if (!speaker) throw new HttpError(410, 'That character is no longer available.', 'gone');
    const paid = core.spend(user.id, st.costs.message, 'Reply from ' + nick(speaker));

    busy.add(chat.id);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (ev) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(ev) + '\n'); };
    const fresh = () => core.selfUser(core.getUser(user.id));
    const ctrl = new AbortController();
    let finished = false;
    res.on('close', () => { if (!finished) ctrl.abort(); });
    try {
      if (text && !regen) {
        const id = newId();
        q.run('INSERT INTO messages (id, chat_id, who, text, created_at) VALUES (?,?,?,?,?)', id, chat.id, 'me', text, core.now());
        send({ t: 'user', message: pubMsg(msgById(id)) });
      }
      if (care) send({ t: 'care', text: st.site.care });
      const history = q.all('SELECT id, who, text FROM (SELECT * FROM messages WHERE chat_id = ? AND id > ? ORDER BY id DESC LIMIT 120) ORDER BY id', chat.id, chat.summary_upto || '')
        .filter((m) => !regen || m.id !== regen.id);
      let msg, alts = null;
      if (regen) {
        alts = parse(regen.alts, null) || [regen.text];
        alts.push('');
        q.run("UPDATE messages SET alts = ?, alt_index = ?, text = '', image = NULL WHERE id = ?", JSON.stringify(alts), alts.length - 1, regen.id);
        msg = msgById(regen.id);
      } else {
        const id = newId();
        q.run("INSERT INTO messages (id, chat_id, who, text, created_at) VALUES (?,?,?,'',?)", id, chat.id, speaker.id, core.now());
        msg = msgById(id);
      }
      send({ t: 'start', message: pubMsg(msg) });

      let out = '', failure = null;
      try {
        const messages = buildMessages({ site: st.site.name, speaker, cast, persona, history, chat, mature, heat: user.heat, care, budget: st.chat.contextTokens });
        for await (const piece of streamChat({ baseUrl: st.chat.baseUrl, apiKey: st.chat.apiKey, model, messages, temperature: st.chat.temperature, maxTokens: st.chat.maxTokens, signal: ctrl.signal })) {
          out += piece;
          send({ t: 'delta', id: msg.id, text: piece });
        }
      } catch (e) {
        failure = e;
      }
      out = tidyReply(out, speaker);
      let held = false;
      if (out && (mature ? minorClaim(out) || (await flagsMinors(st.moderation, out)) : isExplicit(out))) {
        out = mature ? HELD_MATURE : HELD_PG;
        held = true;
      }
      if (!out) {
        // Nothing usable came back: undo the placeholder and hand the Sparks back.
        if (regen) {
          alts.pop();
          q.run('UPDATE messages SET alts = ?, alt_index = ?, text = ?, image = ? WHERE id = ?', alts.length > 1 ? JSON.stringify(alts) : null, regen.alt_index, regen.text, regen.image, regen.id);
        } else q.run('DELETE FROM messages WHERE id = ?', msg.id);
        core.refund(user.id, paid, 'no reply');
        const stopped = ctrl.signal.aborted;
        if (failure && !stopped && !(failure instanceof AiError)) console.error('[sizzle] reply failed:', failure);
        send({ t: 'error', code: stopped ? 'stopped' : 'ai', error: stopped ? 'Stopped.' : failure instanceof AiError ? failure.message : 'The AI model did not answer. Try again.',
          restore: regen ? pubMsg(msgById(regen.id)) : null, remove: regen ? null : msg.id, me: fresh() });
      } else {
        if (regen) {
          alts[alts.length - 1] = out;
          q.run('UPDATE messages SET alts = ?, text = ? WHERE id = ?', JSON.stringify(alts), out, msg.id);
        } else q.run('UPDATE messages SET text = ? WHERE id = ?', out, msg.id);
        q.run('UPDATE chats SET updated_at = ? WHERE id = ?', core.now(), chat.id);
        send({ t: 'end', message: pubMsg(msgById(msg.id)), held, me: fresh() });
        summarizeSoon(user, chat.id);
      }
    } catch (e) {
      console.error('[sizzle] reply crashed:', e);
      send({ t: 'error', code: 'server', error: 'Something went wrong on the server.', me: fresh() });
    } finally {
      finished = true;
      busy.delete(chat.id);
      res.end();
    }
  }, { stream: true });

  // ---------------------------------------------------------------- pictures and voice (only when the admin has connected a service)
  router.on('POST', '/messages/:id/picture', async ({ user, params }) => {
    const st = s();
    if (st.image.kind === 'off' || !st.image.baseUrl) throw new HttpError(503, 'Pictures are not switched on yet.', 'no_images');
    const m = ownMsg(user, params.id);
    const c = m.who === 'me' ? null : core.getChar(m.who);
    if (!c) throw bad('Pictures are made from a character reply.');
    if (!allow('pic:' + user.id, 30, 3600000)) throw new HttpError(429, 'That is a lot of pictures. Try again later.');
    const paid = core.spend(user.id, st.costs.image, 'Picture in chat');
    try {
      // Pictures follow a PG brief in every chat.
      const prompt = `Illustration for a story. ${c.name}: ${c.tagline} ${c.description.slice(0, 300)} Scene: ${m.text.replace(/\*/g, '').slice(0, 500)} ` +
        'Painterly digital illustration, cinematic light. Everyone shown is an adult. Safe for work, fully clothed, no nudity.';
      const img = await makeImage(st.image, prompt);
      const name = newId() + (/jpe?g/.test(img.type) ? '.jpg' : /webp/.test(img.type) ? '.webp' : '.png');
      fs.writeFileSync(path.join(cfg.mediaDir, name), img.bytes);
      q.run('UPDATE messages SET image = ? WHERE id = ?', '/media/' + name, m.id);
    } catch (e) {
      core.refund(user.id, paid, 'picture failed');
      throw new HttpError(502, e instanceof AiError ? e.message : 'The picture could not be made.', 'ai');
    }
    return { message: pubMsg(msgById(m.id)), me: core.selfUser(core.getUser(user.id)) };
  });

  const VOICES = { rounded: 'onyx', buttery: 'nova', airy: 'shimmer', glassy: 'echo' };
  router.on('POST', '/messages/:id/speech', async ({ user, params, res }) => {
    const st = s();
    if (st.voice.kind !== 'openai' || !st.voice.baseUrl) throw new HttpError(409, 'Voices come from your device here.', 'device');
    const m = ownMsg(user, params.id);
    const c = m.who === 'me' ? null : core.getChar(m.who);
    const text = m.text.replace(/\*/g, '').slice(0, 1800).trim();
    if (!text) throw bad('There is nothing to read aloud.');
    if (!allow('tts:' + user.id, 60, 3600000)) throw new HttpError(429, 'That is a lot of listening. Try again later.');
    const paid = core.spend(user.id, st.costs.voice, 'Voice reply');
    let bytes;
    try {
      bytes = await makeSpeech(st.voice, text, VOICES[c && c.voice] || 'onyx');
    } catch (e) {
      core.refund(user.id, paid, 'voice failed');
      throw new HttpError(502, e instanceof AiError ? e.message : 'The voice could not be made.', 'ai');
    }
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' });
    res.end(bytes);
  }, { stream: true });
}
