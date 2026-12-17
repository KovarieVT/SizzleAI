// A stand-in AI service for tests and local tryouts. It speaks the OpenAI wire format, answers with canned
// lines, and remembers what it was asked so tests can check the brief the server sent.
//   node tools/mock-ai.mjs 7999     then use http://127.0.0.1:7999/v1 with the key "test-key"
import http from 'node:http';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export function startMockAi(port = 0) {
  const state = { last: null, calls: [], lastImage: null };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {}
    const json = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.headers.authorization !== 'Bearer test-key') return json(401, { error: { message: 'bad key' } });
    if (req.url === '/v1/models') return json(200, { data: [{ id: 'mock-pg' }, { id: 'mock-mature' }] });
    if (req.url === '/v1/chat/completions') {
      state.last = body;
      state.calls.push(body);
      const sys = String(body.messages[0].content);
      const lastUser = [...body.messages].reverse().find((m) => m.role === 'user');
      // Only the newest paragraph counts: the server joins a member's messages in a row into one turn.
      const said = lastUser ? String(lastUser.content).split('\n\n').pop() : '';
      if (said.includes('[fail]')) return json(500, { error: { message: 'model exploded' } });
      const name = (/^You are writing (.+?), a character/.exec(sys) || [])[1] || 'Someone';
      let text = `*${name.split(' ')[0]} considers that for a moment.* I heard you: "${said.replace(/\[[a-z]+\]/g, '').trim().slice(0, 70)}". Tell me more.`;
      if (said.includes('[explicit]')) text = 'She moans, naked and horny.';
      if (said.includes('[teen]')) text = 'She is 16 years old, she says.';
      if (said.includes('[named]')) text = `${name}: *A nod.* There you are.`;
      if (sys.startsWith('You keep the running memory')) text = 'SUMMARY: they met and talked.';
      if (said.startsWith('Say hello')) text = 'Hello there, friend!';
      if (!body.stream) return json(200, { choices: [{ message: { role: 'assistant', content: text } }] });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const words = text.split(' ');
      for (let i = 0; i < words.length; i++) {
        if (said.includes('[slow]')) await new Promise((r) => setTimeout(r, 80));
        else if (process.env.MOCK_PACE) await new Promise((r) => setTimeout(r, Number(process.env.MOCK_PACE)));
        if (res.destroyed) return;
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: (i ? ' ' : '') + words[i] } }] }) + '\n\n');
      }
      res.write('data: [DONE]\n\n');
      return res.end();
    }
    if (req.url === '/v1/images/generations') {
      state.lastImage = body;
      return json(200, { data: [{ b64_json: PNG }] });
    }
    if (req.url === '/v1/audio/speech') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      return res.end(Buffer.from('ID3-not-really-audio'));
    }
    if (req.url === '/v1/moderations') return json(200, { results: [{ categories: { 'sexual/minors': String(body.input).includes('[modflag]') } }] });
    json(404, { error: { message: 'no such address' } });
  });
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}/v1`, state,
        close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
      })));
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const ai = await startMockAi(Number(process.argv[2]) || 7999);
  console.log('Mock AI service at ' + ai.url + ' (key: test-key)');
}
