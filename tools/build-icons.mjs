// Rebuilds client/js/icons.js from the Lucide icon set (ISC license). Run it after using a new icon name:
//   npm install --no-save lucide-static && node tools/build-icons.mjs
// It keeps every Lucide icon whose name appears as a quoted word in the website's code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.argv[2] || path.join(root, 'node_modules/lucide-static/icons');
const js = path.join(root, 'client/js');
const names = new Set();
for (const file of fs.readdirSync(js)) {
  if (!file.endsWith('.js') || file === 'icons.js') continue;
  for (const m of fs.readFileSync(path.join(js, file), 'utf8').matchAll(/['"]([a-z][a-z0-9-]*)['"]/g)) names.add(m[1]);
}
const icons = {};
for (const n of [...names].sort()) {
  const file = path.join(dir, n + '.svg');
  if (!fs.existsSync(file)) continue;
  icons[n] = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<svg[\s\S]*?>/, '').replace('</svg>', '').replace(/\s*\n\s*/g, '').replace(/ \/>/g, '/>').trim();
}
fs.writeFileSync(path.join(js, 'icons.js'), `// Icons: Lucide (ISC license). Made by tools/build-icons.mjs; do not edit by hand.\nexport const ICONS = ${JSON.stringify(icons, null, 0)};\n`);
console.log(Object.keys(icons).length + ' icons: ' + Object.keys(icons).join(' '));
