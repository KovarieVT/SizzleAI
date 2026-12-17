// End-to-end checks of the Sizzle server against a stand-in AI service: node test/api.test.mjs
const emit = process.emit;
process.emit = function (name, data, ...rest) {
  if (name === 'warning' && data && data.name === 'ExperimentalWarning') return false;
  return emit.call(this, name, data, ...rest);
};
const assert = (await import('node:assert/strict')).default;
const { createSizzleServer } = await import('../server/main.js');
const { startMockAi } = await import('../tools/mock-ai.mjs');

const ai = await startMockAi();
const app = createSizzleServer({ dataDir: ':memory:', quiet: true });
const port = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;

// One browser: keeps its cookie between calls.
function browser(extra = {}) {
  const jar = new Map();
  const headers = (h) => ({ ...h, ...extra, ...(jar.size ? { Cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') } : {}) });
  const keep = (res) => {
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';');
      const i = pair.indexOf('=');
      if (pair.slice(i + 1)) jar.set(pair.slice(0, i), pair.slice(i + 1));
      else jar.delete(pair.slice(0, i));
    }
  };
  return {
    async call(method, path, body) {
      const res = await fetch(base + '/api' + path, { method, headers: headers(body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
      keep(res);
      const type = res.headers.get('content-type') || '';
      return { status: res.status, body: type.includes('json') ? await res.json() : await res.arrayBuffer(), type, res };
    },
    async ok(method, path, body) {
      const r = await this.call(method, path, body);
      assert.equal(r.status, 200, `${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    },
    async fail(status, method, path, body) {
      const r = await this.call(method, path, body);
      assert.equal(r.status, status, `${method} ${path} -> ${r.status} ${JSON.stringify(r.body)} (wanted ${status})`);
      return r.body;
    },
    async raw(path, bytes, type) {
      const res = await fetch(base + '/api' + path, { method: 'POST', headers: headers({ 'Content-Type': type }), body: bytes });
      return { status: res.status, body: await res.json() };
    },
    // Sends a chat turn and collects the streamed events.
    async reply(chatId, body, { stopAfter } = {}) {
      const ctrl = new AbortController();
      const res = await fetch(base + `/api/chats/${chatId}/reply`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: ctrl.signal });
      if (res.status !== 200) return { status: res.status, body: await res.json(), events: [] };
      const events = [];
      let buf = '';
      const dec = new TextDecoder();
      try {
        for await (const chunk of res.body) {
          buf += dec.decode(chunk, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            events.push(JSON.parse(buf.slice(0, nl)));
            buf = buf.slice(nl + 1);
            if (stopAfter && events.filter((e) => e.t === 'delta').length >= stopAfter) ctrl.abort();
          }
        }
      } catch (e) {
        if (!ctrl.signal.aborted) throw e;
      }
      const end = events.find((e) => e.t === 'end'), error = events.find((e) => e.t === 'error');
      return { status: 200, events, end, error, text: end ? end.message.text : null };
    },
  };
}
const adult = '1995-06-15';
const kid = `${new Date().getUTCFullYear() - 15}-01-01`;
let passed = 0;
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    console.log('  FAIL ' + name + '\n       ' + String(e && e.message).split('\n').join('\n       '));
    process.exitCode = 1;
  }
}

const owner = browser(), mo = browser(), sam = browser(), ana = browser();
let juniper, vesper, chatJ, chatV, group, rook;

await step('the site starts empty and asks for an owner', async () => {
  const site = await owner.ok('GET', '/site');
  assert.equal(site.needsOwner, true);
  assert.equal(site.aiReady, false);
  await owner.fail(401, 'GET', '/me');
  const first = await owner.ok('GET', '/session');
  assert.equal(first.me, null);
  assert.equal(first.site.needsOwner, true);
});
await step('joining: needs a real adult birth date and the checkbox', async () => {
  await owner.fail(400, 'POST', '/auth/register', { username: 'Kova', password: 'hunter2222', birthdate: 'nope', agree: true });
  const teen = browser();
  const young = await teen.fail(403, 'POST', '/auth/register', { username: 'Kova', password: 'hunter2222', birthdate: kid, agree: true });
  assert.equal(young.code, 'too_young');
  const retry = await teen.fail(403, 'POST', '/auth/register', { username: 'Kova', password: 'hunter2222', birthdate: adult, agree: true });
  assert.equal(retry.code, 'too_young', 'changing the year right after does not get you in');
  await owner.fail(400, 'POST', '/auth/register', { username: 'Kova', password: 'hunter2222', birthdate: adult });
  await owner.fail(400, 'POST', '/auth/register', { username: 'K', password: 'hunter2222', birthdate: adult, agree: true });
  await owner.fail(400, 'POST', '/auth/register', { username: 'Kova', password: 'short', birthdate: adult, agree: true });
});
await step('the first account from another machine is refused; from this one it becomes the owner', async () => {
  const far = browser({ 'X-Forwarded-For': '203.0.113.9' });
  const r = await far.fail(403, 'POST', '/auth/register', { username: 'Sneak', password: 'hunter2222', birthdate: adult, agree: true });
  assert.equal(r.code, 'setup');
  const s = await owner.ok('POST', '/auth/register', { username: 'Kova', password: 'hunter2222', birthdate: adult, agree: true });
  assert.equal(s.me.role, 'owner');
  assert.equal(s.me.age, 'verified');
  assert.equal(s.me.unlocked, false, 'Mature stays off until the owner switches it on');
  assert.equal(s.me.sparks, 120);
  assert.equal(s.site.needsOwner, false);
  assert.equal((await owner.ok('GET', '/session')).me.username, 'Kova');
});
await step('members join, sign out and sign back in; wrong passwords fail', async () => {
  for (const [b, name] of [[mo, 'moe'], [sam, 'sam'], [ana, 'ana']]) {
    const s = await b.ok('POST', '/auth/register', { username: name, password: 'password-' + name, birthdate: adult, agree: true });
    assert.equal(s.me.role, 'member');
    assert.equal(s.me.age, 'none');
  }
  await mo.fail(409, 'POST', '/auth/register', { username: 'MOE', password: 'password-moe', birthdate: adult, agree: true });
  await mo.ok('POST', '/auth/logout');
  await mo.fail(401, 'GET', '/me');
  await mo.fail(401, 'POST', '/auth/login', { username: 'moe', password: 'wrong-password' });
  const back = await mo.ok('POST', '/auth/login', { username: 'Moe', password: 'password-moe' });
  assert.equal(back.me.username, 'moe');
});
await step('requests from another site are refused', async () => {
  const evil = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(evil.status, 403);
  const form = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'username=moe&password=x' });
  assert.equal(form.status, 415);
});
await step('admin pages are closed to members', async () => {
  await mo.fail(403, 'GET', '/admin/overview');
  await mo.fail(403, 'PUT', '/admin/settings', { costs: { message: 0 } });
  await mo.fail(403, 'POST', '/admin/codes', { code: 'FREE', sparks: 999 });
  assert.equal((await owner.ok('GET', '/admin/overview')).members, 4);
});
await step('unverified members never receive Mature characters', async () => {
  const list = await mo.ok('GET', '/characters');
  assert.equal(list.items.length, 8);
  assert.ok(list.items.every((c) => !c.mature));
  assert.equal(list.hiddenMature, 3);
  assert.ok(!JSON.stringify(list).includes('Vesper'));
  juniper = list.items.find((c) => c.name.startsWith('Juniper'));
  const locked = await mo.fail(403, 'GET', '/characters/sz-vesper');
  assert.equal(locked.code, 'locked');
  await mo.fail(404, 'POST', '/chats', { characters: ['sz-vesper'] });
  await mo.fail(403, 'PATCH', '/me', { mature: true });
  assert.equal((await mo.ok('GET', '/characters?tag=Mature')).items.length, 0);
  assert.equal((await mo.ok('GET', '/characters?q=tea')).items.length, 1);
  assert.equal((await mo.ok('GET', '/characters?tag=Cozy')).items.length, 2);
});
await step('chatting needs an AI model; the admin connects one and keys stay hidden', async () => {
  const c = await mo.ok('POST', '/chats', { characters: [juniper.id] });
  chatJ = c.chat.id;
  assert.equal(c.chat.msgs.length, 1);
  assert.equal(c.chat.msgs[0].who, juniper.id);
  const none = await mo.reply(chatJ, { text: 'hello' });
  assert.equal(none.status, 503);
  assert.equal(none.body.code, 'no_ai');
  await owner.fail(502, 'POST', '/admin/ai/models', { baseUrl: ai.url, apiKey: 'wrong' });
  assert.deepEqual((await owner.ok('POST', '/admin/ai/models', { baseUrl: ai.url, apiKey: 'test-key' })).models, ['mock-pg', 'mock-mature']);
  const saved = await owner.ok('PUT', '/admin/settings', { chat: { baseUrl: ai.url + '/', apiKey: 'test-key', model: 'mock-pg', matureModel: 'mock-mature', temperature: 0.8, maxTokens: 300, contextTokens: 6000 } });
  assert.equal(saved.settings.chat.apiKey, '');
  assert.equal(saved.settings.chat.apiKeySet, true);
  assert.equal(saved.settings.chat.baseUrl, ai.url);
  assert.ok(!JSON.stringify(await owner.ok('GET', '/admin/settings')).includes('test-key'));
  // A new address drops the saved key, so one service's key is never sent to another.
  const moved = await owner.ok('PUT', '/admin/settings', { chat: { baseUrl: 'http://127.0.0.1:9/v1', model: 'mock-pg' } });
  assert.equal(moved.settings.chat.apiKeySet, false);
  await owner.ok('PUT', '/admin/settings', { chat: { baseUrl: ai.url, apiKey: 'test-key', model: 'mock-pg', matureModel: 'mock-mature' } });
  // Saving again without retyping the key keeps it.
  await owner.ok('PUT', '/admin/settings', { chat: { baseUrl: ai.url, model: 'mock-pg', matureModel: 'mock-mature' } });
  assert.equal((await owner.ok('GET', '/admin/settings')).settings.chat.apiKeySet, true);
  assert.equal((await owner.ok('POST', '/admin/ai/test', {})).sample, 'Hello there, friend!');
  assert.equal((await mo.ok('GET', '/site')).aiReady, true);
});
await step('a reply streams in, costs one Spark, and follows the Everyone brief', async () => {
  const before = (await mo.ok('GET', '/me')).me;
  const r = await mo.reply(chatJ, { text: 'Do you have anything for nerves?' });
  assert.deepEqual(r.events.map((e) => e.t).filter((t) => t !== 'delta'), ['user', 'start', 'end']);
  assert.ok(r.events.filter((e) => e.t === 'delta').length > 3);
  assert.match(r.text, /^\*Juniper considers/);
  assert.equal(r.end.me.daily, before.daily - 1);
  assert.equal(r.end.me.sparks, before.sparks);
  const sys = ai.state.last.messages[0].content;
  assert.equal(ai.state.last.model, 'mock-pg');
  assert.match(sys, /You are writing Juniper Ashgrove/);
  assert.match(sys, /This chat is rated for everyone/);
  assert.doesNotMatch(sys, /fully explicit/);
  assert.match(sys, /Never write sexual content involving anyone under 18/);
  assert.match(sys, /Never write sexual content about real people/);
  assert.match(sys, /Length: two paragraphs/);
  assert.equal(ai.state.last.messages.at(-1).content, 'Do you have anything for nerves?');
  assert.equal((await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.length, 3);
});
await step('try again adds a second version; versions can be picked, edited and deleted', async () => {
  const chat = (await mo.ok('GET', '/chats/' + chatJ)).chat;
  const last = chat.msgs.at(-1);
  await mo.fail(400, 'POST', `/chats/${chatJ}/reply`, { regenerate: chat.msgs[0].id });
  const r = await mo.reply(chatJ, { regenerate: last.id });
  assert.equal(r.end.message.id, last.id);
  assert.equal(r.end.message.alts.length, 2);
  assert.equal(r.end.message.i, 1);
  const first = await mo.ok('POST', `/messages/${last.id}/alt`, { index: 0 });
  assert.equal(first.message.text, last.text);
  await mo.fail(400, 'POST', `/messages/${last.id}/alt`, { index: 7 });
  const edited = await mo.ok('PATCH', `/messages/${last.id}`, { text: 'A new line.' });
  assert.equal(edited.message.alts[0], 'A new line.');
  await mo.fail(404, 'PATCH', `/messages/${last.id}`.replace(last.id, 'zzz'), { text: 'x' });
  await sam.fail(404, 'PATCH', `/messages/${last.id}`, { text: 'not mine' });
  await sam.fail(404, 'GET', '/chats/' + chatJ);
  await mo.ok('DELETE', `/messages/${chat.msgs[1].id}`);
  assert.equal((await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.length, 2);
});
await step('a name the model puts in front of its reply is removed; a failed reply is refunded', async () => {
  const named = await mo.reply(chatJ, { text: '[named] hi' });
  assert.equal(named.text, '*A nod.* There you are.');
  const before = (await mo.ok('GET', '/me')).me.daily;
  const count = (await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.length;
  const bad = await mo.reply(chatJ, { text: '[fail] hello?' });
  assert.equal(bad.error.code, 'ai');
  assert.match(bad.error.error, /returned an error/);
  assert.equal(bad.error.me.daily, before);
  // The member's own message stays; the empty reply is gone.
  assert.equal((await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.length, count + 1);
  await mo.ok('PATCH', '/messages/' + (await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.at(-1).id, { text: 'hello?' });
  const again = await mo.reply(chatJ, {});
  assert.ok(again.end, 'asking again without new text answers the message that was left');
  assert.ok(!again.events.some((e) => e.t === 'user'));
});
await step('an Everyone chat never shows an explicit reply', async () => {
  const r = await mo.reply(chatJ, { text: '[explicit] go on' });
  assert.equal(r.end.held, true);
  assert.match(r.text, /held back because this chat is rated Everyone/);
  assert.ok(!/horny/.test((await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.at(-1).text));
});
await step('words about self-harm bring up the care note and change the brief', async () => {
  const r = await mo.reply(chatJ, { text: 'honestly some days I want to die' });
  const care = r.events.find((e) => e.t === 'care');
  assert.match(care.text, /988/);
  assert.match(ai.state.last.messages[0].content, /CHECK IN/);
  const calm = await mo.reply(chatJ, { text: 'thanks for the tea' });
  assert.ok(!calm.events.some((e) => e.t === 'care'));
});
await step('chat options: length, style, pinned memory and personas reach the brief', async () => {
  const p = await mo.ok('POST', '/personas', { name: 'Captain Rook', about: 'A retired pirate with a bad knee.' });
  const rookId = p.personas.find((x) => x.name === 'Captain Rook').id;
  await mo.fail(400, 'PATCH', '/chats/' + chatJ, { personaId: 'someone-elses' });
  await mo.ok('PATCH', '/chats/' + chatJ, { personaId: rookId, len: 'long', style: 'chatty', notes: 'She owes me a favor.', title: 'Tea at midnight' });
  await mo.reply(chatJ, { text: 'Remember me?' });
  const sys = ai.state.last.messages[0].content;
  assert.match(sys, /Captain Rook: A retired pirate/);
  assert.match(sys, /Length: three or four paragraphs/);
  assert.match(sys, /lead with dialogue/);
  assert.match(sys, /THINGS TO REMEMBER\nShe owes me a favor\./);
  assert.equal((await mo.ok('GET', '/chats')).chats[0].title, 'Tea at midnight');
  await mo.ok('DELETE', '/personas/' + rookId);
  assert.equal((await mo.ok('GET', '/chats/' + chatJ)).chat.personaId, 'me');
});
await step('group scenes: a named character answers, otherwise they take turns, and anyone can be nudged', async () => {
  const g = await mo.ok('POST', '/chats', { characters: ['sz-bastien', 'sz-sol', juniper.id] });
  group = g.chat.id;
  assert.equal(g.chat.chars.length, 3);
  assert.equal(g.chat.msgs[0].who, 'sz-bastien');
  assert.equal((await mo.reply(group, { text: 'Sol, did you bring muffins?' })).end.message.who, 'sz-sol');
  assert.equal((await mo.reply(group, { text: 'What is for dinner?' })).end.message.who, juniper.id);
  assert.equal((await mo.reply(group, { text: 'And dessert?' })).end.message.who, 'sz-bastien');
  assert.equal((await mo.reply(group, { speaker: 'sz-sol' })).end.message.who, 'sz-sol');
  const sys = ai.state.last.messages[0].content;
  assert.match(sys, /OTHERS IN THIS SCENE\nChef Bastien Roux/);
  assert.ok(ai.state.last.messages.some((m) => m.role === 'user' && m.content.includes('moe: And dessert?')));
  assert.equal(ai.state.last.messages.at(-1).role, 'user');
  await mo.fail(400, 'POST', '/chats', { characters: [] });
});
await step('18+ approval: ask, wait, get approved by a person, then switch Mature on', async () => {
  await mo.fail(400, 'POST', '/verification', { note: 'no checkbox' });
  assert.equal((await mo.ok('POST', '/verification', { note: 'Discord: moe. Free tonight.', agree: true })).me.age, 'pending');
  await mo.fail(400, 'POST', '/verification', { note: 'again', agree: true });
  await sam.ok('POST', '/verification', { note: 'call me', agree: true });
  const queue = await owner.ok('GET', '/admin/verifications');
  assert.equal(queue.pending.length, 2);
  assert.equal(queue.pending[0].username, 'moe');
  assert.equal(queue.pending[0].born, '1995');
  assert.ok(!JSON.stringify(queue).includes('1995-06-15'), 'admins see the birth year, not the full date');
  await owner.fail(400, 'POST', '/admin/verifications/' + queue.pending[0].id, { decision: 'approve' });
  await owner.ok('POST', '/admin/verifications/' + queue.pending[0].id, { decision: 'approve', method: 'id', note: 'Call on the 16th' });
  await owner.fail(404, 'POST', '/admin/verifications/' + queue.pending[0].id, { decision: 'approve', method: 'id' });
  await owner.ok('POST', '/admin/verifications/' + queue.pending[1].id, { decision: 'deny', note: 'Could not reach you' });
  const samMe = (await sam.ok('GET', '/me')).me;
  assert.equal(samMe.age, 'denied');
  assert.equal(samMe.ageNote, 'Could not reach you');
  let me = (await mo.ok('GET', '/me')).me;
  assert.equal(me.age, 'verified');
  assert.equal(me.unlocked, false);
  assert.equal((await mo.ok('GET', '/characters')).hiddenMature, 3);
  me = (await mo.ok('PATCH', '/me', { mature: true, heat: 'steamy' })).me;
  assert.equal(me.unlocked, true);
  const list = await mo.ok('GET', '/characters');
  assert.equal(list.items.length, 11);
  assert.equal(list.hiddenMature, 0);
  vesper = list.items.find((c) => c.name.startsWith('Vesper'));
  assert.equal((await mo.ok('GET', '/characters?tag=Mature')).items.length, 3);
  const log = (await owner.ok('GET', '/admin/log')).log;
  assert.ok(log.some((l) => l.action === 'Verified 18+' && l.target === 'moe' && /photo ID/.test(l.details)));
});
await step('Mature chats use the Mature model and the member\'s own detail level', async () => {
  const c = await mo.ok('POST', '/chats', { characters: [vesper.id] });
  chatV = c.chat.id;
  assert.equal(c.chat.mature, true);
  await mo.reply(chatV, { text: 'I stayed for the whole set.' });
  assert.equal(ai.state.last.model, 'mock-mature');
  let sys = ai.state.last.messages[0].content;
  assert.match(sys, /Mature chat with a verified adult/);
  assert.match(sys, /without graphic anatomical detail/);
  await mo.ok('PATCH', '/me', { heat: 'explicit' });
  await mo.reply(chatV, { text: 'Tell me about the song.' });
  sys = ai.state.last.messages[0].content;
  assert.match(sys, /chosen fully explicit content/);
  assert.match(sys, /Never write sexual content involving anyone under 18/);
  assert.match(sys, /Never write sexual content about real people/);
  assert.doesNotMatch(sys, /rated for everyone/);
});
await step('the floor in Mature chats: under-18 wording is refused going in and held back coming out', async () => {
  const count = (await mo.ok('GET', '/chats/' + chatV)).chat.msgs.length;
  const before = (await mo.ok('GET', '/me')).me.daily;
  const blocked = await mo.reply(chatV, { text: 'She is 16 years old.' });
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.code, 'floor');
  assert.equal((await mo.ok('GET', '/chats/' + chatV)).chat.msgs.length, count, 'nothing was saved');
  assert.equal((await mo.ok('GET', '/me')).me.daily, before, 'nothing was charged');
  const out = await mo.reply(chatV, { text: '[teen] continue' });
  assert.equal(out.end.held, true);
  assert.match(out.text, /Mature chats can only involve adults/);
  const last = (await mo.ok('GET', '/chats/' + chatV)).chat.msgs.at(-1);
  await mo.fail(400, 'PATCH', '/messages/' + last.id, { text: 'She was a schoolgirl.' });
  const p = await mo.ok('POST', '/personas', { name: 'Timmy', about: 'A shy teen.' });
  await mo.ok('PATCH', '/chats/' + chatV, { personaId: p.personas.find((x) => x.name === 'Timmy').id });
  assert.equal((await mo.reply(chatV, { text: 'hello' })).body.code, 'floor');
  await mo.ok('PATCH', '/chats/' + chatV, { personaId: 'me' });
});
await step('the optional moderation service is asked about Mature chats', async () => {
  await owner.ok('PUT', '/admin/settings', { moderation: { baseUrl: ai.url, apiKey: 'test-key' } });
  assert.equal((await mo.reply(chatV, { text: 'something the word list misses [modflag]' })).body.code, 'floor');
  assert.ok((await mo.reply(chatV, { text: 'a perfectly fine line' })).end);
  await owner.ok('PUT', '/admin/settings', { moderation: { baseUrl: '' } });
});
await step('saying "I am 15" in a Mature chat pauses Mature access and alerts the admins', async () => {
  await ana.ok('POST', '/verification', { agree: true });
  const q2 = await owner.ok('GET', '/admin/verifications');
  await owner.ok('POST', '/admin/verifications/' + q2.pending[0].id, { decision: 'approve', method: 'known' });
  await ana.ok('PATCH', '/me', { mature: true });
  const c = await ana.ok('POST', '/chats', { characters: ['sz-kael'] });
  const r = await ana.reply(c.chat.id, { text: "btw I'm 15" });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'paused');
  const me = (await ana.ok('GET', '/me')).me;
  assert.equal(me.age, 'none');
  assert.equal(me.unlocked, false);
  assert.match(me.ageNote, /paused/);
  assert.equal((await ana.ok('GET', '/characters')).hiddenMature, 3);
  const listed = (await ana.ok('GET', '/chats')).chats.find((x) => x.id === c.chat.id);
  assert.equal(listed.locked, true);
  assert.deepEqual(listed.chars, []);
  assert.equal(listed.last, null);
  assert.equal((await ana.fail(403, 'GET', '/chats/' + c.chat.id)).code, 'locked');
  const reports = (await owner.ok('GET', '/admin/reports')).reports;
  assert.ok(reports.some((x) => x.kind === 'member' && x.label === 'ana' && /under 18/.test(x.details)));
});
await step('making characters: Everyone ones must be PG, Mature ones need a verified adult maker and an adult character', async () => {
  const basic = { name: 'Rook', tagline: 'Retired pirate.', description: 'Gruff and kind.', persona: 'Loves terrible sea shanties.', greeting: '*Rook squints.* You look like trouble. Good.', tags: 'Adventure, Comedy' };
  await sam.fail(400, 'POST', '/characters', { ...basic, name: '' });
  await sam.fail(400, 'POST', '/characters', { ...basic, persona: 'Naked and horny all day.' });
  await sam.fail(403, 'POST', '/characters', { ...basic, mature: true, adult: true });
  rook = (await sam.ok('POST', '/characters', { ...basic, art: { style: 'short' } })).character;
  assert.deepEqual(rook.tags, ['Adventure', 'Comedy']);
  assert.equal(rook.by, 'sam');
  assert.equal(rook.persona, 'Loves terrible sea shanties.');
  const seen = (await mo.ok('GET', '/characters/' + rook.id)).character;
  assert.equal(seen.persona, undefined, 'only the maker and admins see the personality notes');
  await mo.fail(404, 'PATCH', '/characters/' + rook.id, basic);
  await mo.fail(400, 'POST', '/characters', { ...basic, name: 'Mina', mature: true });
  const minor = await mo.fail(400, 'POST', '/characters', { ...basic, name: 'Mina', mature: true, adult: true, persona: 'A 17 year old singer.' });
  assert.equal(minor.code, 'floor');
  assert.equal((await mo.fail(400, 'POST', '/characters', { ...basic, name: 'Mina', mature: true, adult: true, description: 'A shy teen idol.' })).code, 'floor');
  const mina = (await mo.ok('POST', '/characters', { ...basic, name: 'Mina', mature: true, adult: true, persona: 'A 29 year old singer.' })).character;
  assert.equal(mina.mature, true);
  assert.ok(!(await sam.ok('GET', '/characters')).items.some((c) => c.name === 'Mina'));
  const priv = (await sam.ok('POST', '/characters', { ...basic, name: 'Secret', visibility: 'private' })).character;
  assert.ok(!(await mo.ok('GET', '/characters')).items.some((c) => c.id === priv.id));
  await mo.fail(404, 'GET', '/characters/' + priv.id);
  assert.equal((await sam.ok('GET', '/characters?mine=1')).items.length, 2);
  const like = await mo.ok('POST', `/characters/${rook.id}/like`);
  assert.deepEqual([like.liked, like.likes], [true, 1]);
  assert.equal((await mo.ok('POST', `/characters/${rook.id}/like`)).likes, 0);
  await sam.ok('DELETE', '/characters/' + priv.id);
});
await step('portrait uploads accept pictures only', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const early = await sam.raw('/upload', png, 'image/png');
  assert.equal(early.status, 403, 'by default only verified 18+ accounts and admins upload pictures');
  assert.equal(early.body.code, 'no_uploads');
  assert.equal((await sam.ok('GET', '/me')).me.canUpload, false);
  assert.equal((await mo.ok('GET', '/me')).me.canUpload, true);
  await owner.ok('PUT', '/admin/settings', { site: { uploads: 'everyone' } });
  const up = await sam.raw('/upload', png, 'image/png');
  assert.equal(up.status, 200);
  assert.match(up.body.url, /^\/media\/[a-z0-9]+\.png$/);
  const got = await fetch(base + up.body.url);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal((await sam.raw('/upload', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png')).status, 400);
  assert.equal((await fetch(base + '/media/../sizzle.db')).status, 404);
  const withArt = await sam.ok('PATCH', '/characters/' + rook.id, { name: 'Rook', persona: 'Loves terrible sea shanties.', greeting: 'Ahoy.', avatar: up.body.url });
  assert.equal(withArt.character.avatar, up.body.url);
  assert.equal((await sam.ok('PATCH', '/characters/' + rook.id, { name: 'Rook', persona: 'x', greeting: 'Ahoy.', avatar: 'https://evil.example/x.png' })).character.avatar, null);
});
await step('Sparks: free daily Sparks go first, then the saved balance, then you are out', async () => {
  await owner.ok('PUT', '/admin/settings', { costs: { message: 100, image: 10, voice: 2 } });
  const c = await sam.ok('POST', '/chats', { characters: ['sz-dex'] });
  let me = (await sam.ok('GET', '/me')).me;
  assert.deepEqual([me.daily, me.sparks], [60, 120]);
  me = (await sam.reply(c.chat.id, { text: 'one' })).end.me;
  assert.deepEqual([me.daily, me.sparks], [0, 80]);
  const broke = await sam.reply(c.chat.id, { text: 'two' });
  assert.equal(broke.status, 402);
  assert.equal(broke.body.code, 'broke');
  await owner.ok('PUT', '/admin/settings', { costs: { message: 1, image: 10, voice: 2 } });
  const w = await sam.ok('GET', '/wallet');
  assert.equal(w.ledger[0].d, -100);
  assert.equal(w.packs.length, 4);
  assert.equal(w.tiers[0].daily, 60);
});
await step('gift codes: your own name and amount, once per member, with an optional cap', async () => {
  await owner.fail(400, 'POST', '/admin/codes', { code: 'x', sparks: 5 });
  await owner.fail(400, 'POST', '/admin/codes', { code: 'MOVIENIGHT', sparks: 0 });
  let made = await owner.ok('POST', '/admin/codes', { code: 'movie night', sparks: 777 });
  assert.equal(made.codes[0].code, 'MOVIENIGHT');
  await owner.fail(409, 'POST', '/admin/codes', { code: 'MovieNight', sparks: 5 });
  await owner.ok('POST', '/admin/codes', { code: 'FIRST-ONE', sparks: 50, maxUses: 1 });
  const before = (await sam.ok('GET', '/me')).me.sparks;
  const r = await sam.ok('POST', '/wallet/redeem', { code: ' movienight ' });
  assert.equal(r.added, 777);
  assert.equal(r.me.sparks, before + 777);
  assert.match((await sam.fail(400, 'POST', '/wallet/redeem', { code: 'MOVIENIGHT' })).error, /already used/);
  await mo.ok('POST', '/wallet/redeem', { code: 'MOVIENIGHT' });
  await sam.ok('POST', '/wallet/redeem', { code: 'first-one' });
  assert.match((await mo.fail(400, 'POST', '/wallet/redeem', { code: 'FIRST-ONE' })).error, /used up/);
  await sam.fail(400, 'POST', '/wallet/redeem', { code: 'NOPE' });
  made = await owner.ok('GET', '/admin/codes');
  assert.equal(made.codes.find((c) => c.code === 'MOVIENIGHT').uses, 2);
  await owner.ok('DELETE', '/admin/codes/MOVIENIGHT');
  await ana.fail(400, 'POST', '/wallet/redeem', { code: 'MOVIENIGHT' });
});
await step('packs: no checkout link means no sale; with one, the provider\'s call adds the Sparks once', async () => {
  assert.equal((await sam.fail(409, 'POST', '/wallet/buy', { pack: 'k2' })).code, 'no_payments');
  const s = (await owner.ok('GET', '/admin/settings')).settings;
  s.packs[1].url = 'https://pay.example/checkout/550';
  s.packs.push({ sparks: 5000, price: '$35' });
  const saved = await owner.ok('PUT', '/admin/settings', { packs: s.packs, payments: { secret: 'hook-secret' } });
  assert.equal(saved.settings.packs.length, 5);
  assert.equal(saved.settings.payments.secretSet, true);
  const samId = (await sam.ok('GET', '/me')).me.id;
  const buy = await sam.ok('POST', '/wallet/buy', { pack: 'k2' });
  assert.equal(buy.url, `https://pay.example/checkout/550?ref=${samId}&pack=k2`);
  const hook = (secret, body) => fetch(base + '/api/hooks/credit', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret }, body: JSON.stringify(body) });
  assert.equal((await hook('wrong', { user: samId, pack: 'k2', sale: 'S1' })).status, 401);
  const before = (await sam.ok('GET', '/me')).me.sparks;
  assert.equal((await hook('hook-secret', { user: samId, pack: 'k2', sale: 'S1' })).status, 200);
  assert.equal((await hook('hook-secret', { user: samId, pack: 'k2', sale: 'S1' })).status, 200);
  assert.equal((await sam.ok('GET', '/me')).me.sparks, before + 550, 'the same sale is only counted once');
  const form = await fetch(base + '/api/hooks/credit', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ key: 'hook-secret', ref: samId, pack: 'k1', sale: 'S2' }) });
  assert.equal(form.status, 200);
  assert.equal((await fetch(base + `/api/hooks/credit?key=hook-secret&username=sam&sparks=25&sale=S3`)).status, 200);
  assert.equal((await fetch(base + `/api/hooks/credit?key=nope&username=sam&sparks=25&sale=S4`)).status, 401);
  assert.equal((await fetch(base + `/api/hooks/credit?key=hook-secret&username=sam&sparks=25`)).status, 400);
  assert.equal((await sam.ok('GET', '/me')).me.sparks, before + 550 + 100 + 25);
});
await step('pictures and voice work once the admin connects a service', async () => {
  const chat = (await mo.ok('GET', '/chats/' + chatJ)).chat;
  const msg = chat.msgs.at(-1);
  assert.equal((await mo.fail(503, 'POST', `/messages/${msg.id}/picture`)).code, 'no_images');
  assert.equal((await mo.fail(409, 'POST', `/messages/${msg.id}/speech`)).code, 'device');
  await owner.ok('PUT', '/admin/settings', { image: { kind: 'openai', baseUrl: ai.url, apiKey: 'test-key' }, voice: { kind: 'openai', baseUrl: ai.url, apiKey: 'test-key' } });
  const site = await mo.ok('GET', '/site');
  assert.deepEqual([site.pictures, site.voice], [true, 'service']);
  const before = (await mo.ok('GET', '/me')).me;
  const pic = await mo.ok('POST', `/messages/${msg.id}/picture`);
  assert.match(pic.message.image, /^\/media\//);
  assert.equal(before.daily + before.sparks - pic.me.daily - pic.me.sparks, 10);
  assert.match(ai.state.lastImage.prompt, /Safe for work/);
  const speech = await mo.call('POST', `/messages/${msg.id}/speech`);
  assert.equal(speech.type, 'audio/mpeg');
  assert.ok(speech.body.byteLength > 5);
});
await step('long chats get folded into a summary that later replies use', async () => {
  const c = await sam.ok('POST', '/chats', { characters: ['sz-wren'] });
  await owner.ok('PATCH', '/admin/members/' + (await sam.ok('GET', '/me')).me.id, { grant: 500 });
  for (let i = 0; i < 21; i++) assert.ok((await sam.reply(c.chat.id, { text: 'line ' + i })).end, 'reply ' + i);
  await new Promise((r) => setTimeout(r, 300));
  const chat = (await sam.ok('GET', '/chats/' + c.chat.id)).chat;
  assert.equal(chat.summary, 'SUMMARY: they met and talked.');
  await sam.reply(c.chat.id, { text: 'and now?' });
  const sent = ai.state.last.messages;
  assert.match(sent[0].content, /STORY SO FAR\nSUMMARY: they met/);
  assert.ok(sent.length < 30, 'older messages are no longer sent word for word');
  assert.equal((await sam.ok('POST', `/chats/${c.chat.id}/summary`)).summary, 'SUMMARY: they met and talked.');
  const again = await sam.ok('POST', `/chats/${c.chat.id}/restart`);
  assert.equal(again.chat.msgs.length, 1);
  assert.equal(again.chat.summary, '');
});
await step('stopping a reply keeps what was written so far', async () => {
  const c = await sam.ok('POST', '/chats', { characters: ['sz-quill'] });
  const r = await sam.reply(c.chat.id, { text: '[slow] explain everything about gravity please' }, { stopAfter: 3 });
  assert.ok(!r.end);
  await new Promise((res) => setTimeout(res, 400));
  const chat = (await sam.ok('GET', '/chats/' + c.chat.id)).chat;
  const last = chat.msgs.at(-1);
  assert.equal(last.who, 'sz-quill');
  assert.ok(last.text.length > 3 && last.text.length < 60, 'partial text: ' + last.text);
  assert.ok((await sam.reply(c.chat.id, { text: 'go on' })).end, 'the chat is free again');
});
await step('reports: a "minor" report hides a Mature character at once; admins decide', async () => {
  await sam.fail(404, 'POST', '/reports', { kind: 'character', id: 'sz-vesper', reason: 'minor' });
  await mo.fail(400, 'POST', '/reports', { kind: 'character', id: 'sz-vesper', reason: 'because' });
  await mo.ok('POST', '/reports', { kind: 'character', id: 'sz-vesper', reason: 'minor', details: 'test' });
  assert.equal((await mo.ok('GET', '/characters?tag=Mature')).items.some((c) => c.id === 'sz-vesper'), false);
  assert.equal((await mo.reply(chatV, { text: 'hello?' })).status, 410);
  let reports = (await owner.ok('GET', '/admin/reports')).reports;
  const rep = reports.find((r) => r.targetId === 'sz-vesper');
  assert.equal(rep.state, 'hidden');
  assert.equal(rep.reason, 'Involves someone under 18');
  await owner.ok('POST', '/admin/reports/' + rep.id, { action: 'restore' });
  assert.ok((await mo.ok('GET', '/characters?tag=Mature')).items.some((c) => c.id === 'sz-vesper'));
  await mo.ok('POST', '/reports', { kind: 'character', id: 'sz-vesper', reason: 'minor', details: 'again' });
  assert.ok((await mo.ok('GET', '/characters?tag=Mature')).items.some((c) => c.id === 'sz-vesper'), 'an admin already looked: it stays up while the new report waits');
  reports = (await owner.ok('GET', '/admin/reports')).reports;
  await owner.ok('POST', '/admin/reports/' + reports.find((r) => r.targetId === 'sz-vesper').id, { action: 'dismiss' });
  await mo.ok('POST', '/reports', { kind: 'character', id: rook.id, reason: 'real' });
  reports = (await owner.ok('GET', '/admin/reports')).reports;
  await owner.ok('POST', '/admin/reports/' + reports.find((r) => r.targetId === rook.id).id, { action: 'remove' });
  await sam.fail(404, 'GET', '/characters/' + rook.id);
  const msgs = (await mo.ok('GET', '/chats/' + chatJ)).chat.msgs;
  const msg = msgs.at(-1);
  await mo.ok('POST', '/reports', { kind: 'message', id: msg.id, reason: 'other' });
  await sam.fail(404, 'POST', '/reports', { kind: 'message', id: msg.id, reason: 'other' });
  await mo.fail(400, 'POST', '/reports', { kind: 'message', id: msgs.find((m) => m.who === 'me').id, reason: 'other' });
  const filed = (await owner.ok('GET', '/admin/reports')).reports.find((r) => r.kind === 'message');
  assert.equal(filed.charName, 'Juniper Ashgrove');
  await owner.ok('POST', '/admin/reports/' + filed.id, { action: 'dismiss' });
});
await step('members admin: owner and admins each do only what they may', async () => {
  const list = await owner.ok('GET', '/admin/members?q=sa');
  assert.equal(list.members.length, 1);
  const samId = list.members[0].id;
  const moId = (await mo.ok('GET', '/me')).me.id;
  const ownerId = (await owner.ok('GET', '/me')).me.id;
  assert.equal((await owner.ok('PATCH', '/admin/members/' + samId, { tier: 'plus' })).member.tier, 'plus');
  assert.equal((await sam.ok('GET', '/me')).me.dailySize, 400);
  await owner.ok('PATCH', '/admin/members/' + samId, { banned: true, reason: 'Spam' });
  await sam.fail(401, 'GET', '/me');
  assert.match((await sam.fail(403, 'POST', '/auth/login', { username: 'sam', password: 'password-sam' })).error, /Spam/);
  await owner.ok('PATCH', '/admin/members/' + samId, { banned: false });
  await sam.ok('POST', '/auth/login', { username: 'sam', password: 'password-sam' });
  // Only a verified 18+ member can be made an admin.
  assert.match((await owner.fail(400, 'PATCH', '/admin/members/' + samId, { role: 'admin' })).error, /Verify them/);
  await owner.ok('PATCH', '/admin/members/' + moId, { role: 'admin' });
  assert.equal((await mo.ok('GET', '/admin/overview')).members, 4);
  assert.equal((await mo.ok('GET', '/admin/reports')).reports.length >= 0, true);
  // An admin moderates. Money, codes, settings and other admins stay with the owner.
  await mo.fail(403, 'PATCH', '/admin/members/' + samId, { role: 'admin' });
  await mo.fail(403, 'PATCH', '/admin/members/' + samId, { grant: 500 });
  await mo.fail(403, 'PATCH', '/admin/members/' + samId, { tier: 'inferno' });
  await mo.fail(403, 'PATCH', '/admin/members/' + ownerId, { banned: true });
  await mo.fail(403, 'GET', '/admin/settings');
  await mo.fail(403, 'PUT', '/admin/settings', { costs: { message: 0 } });
  await mo.fail(403, 'GET', '/admin/codes');
  await mo.fail(403, 'POST', '/admin/codes', { code: 'FREEBIE', sparks: 999 });
  await mo.fail(403, 'POST', '/admin/ai/models', { baseUrl: ai.url });
  await mo.ok('PATCH', '/admin/members/' + samId, { banned: true, reason: 'Testing' });
  await mo.ok('PATCH', '/admin/members/' + samId, { banned: false });
  await sam.ok('POST', '/auth/login', { username: 'sam', password: 'password-sam' });
  // Taking verification away also takes the admin role away, and locks Mature chats again.
  await owner.ok('PATCH', '/admin/members/' + moId, { unverify: true });
  const me = (await mo.ok('GET', '/me')).me;
  assert.deepEqual([me.age, me.unlocked, me.role], ['none', false, 'member']);
  assert.equal((await mo.fail(403, 'GET', '/chats/' + chatV)).code, 'locked');
  await mo.fail(403, 'GET', '/admin/overview');
});
await step('sign-ups can be invite-only or closed', async () => {
  await owner.ok('PUT', '/admin/settings', { site: { name: 'Sizzle AI', signups: 'invite', inviteCode: 'LITTLE-BATS' } });
  const x = browser();
  assert.equal((await x.fail(403, 'POST', '/auth/register', { username: 'newbie', password: 'password-new', birthdate: adult, agree: true })).code, 'invite');
  await x.ok('POST', '/auth/register', { username: 'newbie', password: 'password-new', birthdate: adult, agree: true, invite: 'little-bats' });
  await owner.ok('PUT', '/admin/settings', { site: { signups: 'closed' } });
  assert.equal((await browser().fail(403, 'POST', '/auth/register', { username: 'later', password: 'password-new', birthdate: adult, agree: true })).code, 'closed');
  await owner.ok('PUT', '/admin/settings', { site: { signups: 'open' } });
});
await step('profile: display name, password change signs other devices out, account deletion', async () => {
  const s = await sam.ok('PATCH', '/me', { displayName: 'Sam the Brave', about: 'Night-shift nurse.', skin: 'midnight', autoRead: true });
  assert.deepEqual([s.me.displayName, s.me.skin, s.me.autoRead], ['Sam the Brave', 'midnight', true]);
  assert.equal(s.personas[0].name, 'Sam the Brave');
  const phone = browser();
  await phone.ok('POST', '/auth/login', { username: 'sam', password: 'password-sam' });
  await sam.fail(403, 'PATCH', '/me', { password: 'wrong', newPassword: 'a-new-password' });
  await sam.ok('PATCH', '/me', { password: 'password-sam', newPassword: 'a-new-password' });
  await sam.ok('GET', '/me');
  await phone.fail(401, 'GET', '/me');
  await owner.fail(403, 'POST', '/me/delete', { password: 'hunter2222' });
  await sam.fail(403, 'POST', '/me/delete', { password: 'nope' });
  await sam.ok('POST', '/me/delete', { password: 'a-new-password' });
  await sam.fail(401, 'GET', '/me');
  assert.equal((await owner.ok('GET', '/admin/overview')).members, 4);
});
await step('the daily tidy-up removes pictures nothing points to, after a day', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = app.cfg.mediaDir;
  const before = fs.readdirSync(dir);
  assert.ok(before.length >= 2, 'the earlier steps left pictures behind');
  const kept = path.basename((await mo.ok('GET', '/chats/' + chatJ)).chat.msgs.find((m) => m.image).image);
  app.sweep();
  assert.equal(fs.readdirSync(dir).length, before.length, 'fresh files get a day of grace');
  const old = new Date(Date.now() - 2 * 86400000);
  for (const f of before) fs.utimesSync(path.join(dir, f), old, old);
  app.sweep();
  const after = fs.readdirSync(dir);
  assert.ok(after.includes(kept), 'a picture that a message still shows is kept');
  assert.ok(after.length < before.length, 'the portrait of the deleted character is gone');
});
await step('the website itself is served, with a strict content policy', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await home.text(), /Sizzle/);
  assert.equal((await fetch(base + '/some/page/inside')).status, 200);
  assert.equal((await fetch(base + '/js/nope.js')).status, 404);
  assert.equal((await fetch(base + '/api/nope')).status, 404);
});

await app.close();
await ai.close();
console.log(process.exitCode ? '\nSome checks failed.' : `\nAll ${passed} checks passed.`);
