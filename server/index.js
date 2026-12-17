#!/usr/bin/env node
// Sizzle AI server entry point.
//   node server/index.js [--port 7878] [--host 127.0.0.1] [--data ./data]
// Settings from the environment: PORT, HOST, SIZZLE_DATA, SIZZLE_SETUP_KEY, SIZZLE_TRUST_PROXY.
// Node's built-in SQLite still prints an "experimental" notice on some versions; hide just that one.
const emit = process.emit;
process.emit = function (name, data, ...rest) {
  if (name === 'warning' && data && data.name === 'ExperimentalWarning' && /sqlite/i.test(String(data.message))) return false;
  return emit.call(this, name, data, ...rest);
};

const { startFromCli } = await import('./main.js');
startFromCli(process.argv.slice(2));
