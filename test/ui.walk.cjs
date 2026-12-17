// A walk through the whole website in a real browser, against a stand-in AI service. It checks what shows up
// on screen at each step and saves pictures along the way.
//   npm install --no-save playwright   (once; any Chromium-based browser works)
//   node test/ui.walk.cjs [folder for pictures]
// CHROME=/path/to/chrome picks the browser; PLAYWRIGHT=/path/to/playwright picks the library.
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const out = path.resolve(process.argv[2] || 'shots');
fs.mkdirSync(out, { recursive: true });
const steps = [];
let page, base, errors = [];

const shot = (name, full) => page.screenshot({ path: path.join(out, name + '.png'), fullPage: !!full });
const see = async (text, timeout = 6000) => { await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout }); };
const gone = async (text, timeout = 6000) => { await page.getByText(text, { exact: false }).first().waitFor({ state: 'hidden', timeout }); };
const tap = (name, opts = {}) => page.getByRole(opts.role || 'button', { name, exact: opts.exact !== false }).first().click();
const tab = (name) => page.locator('nav.tabs').getByRole('button', { name, exact: true }).click();
const fill = (id, text) => page.locator('#' + id).fill(text);
const closeSheet = () => page.locator('.sheet').getByRole('button', { name: 'Close' }).click();
const quiet = () => page.waitForFunction(() => !document.querySelector('.dots, .caret, .sendbtn.stop'), null, { timeout: 15000 });
async function step(name, fn) {
  const before = errors.length;
  try {
    await fn();
    const fresh = errors.slice(before);
    if (fresh.length) throw new Error('the page reported: ' + fresh.join(' | '));
    steps.push('  ok   ' + name);
  } catch (e) {
    steps.push('  FAIL ' + name + '\n       ' + String(e.message).split('\n')[0]);
    process.exitCode = 1;
    await shot('fail-' + name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)).catch(() => {});
  }
}
async function join(name, password, year = '1995') {
  await fill('j-name', name);
  await fill('j-pass', password);
  await page.locator('#j-m').selectOption('6');
  await page.locator('#j-d').selectOption('15');
  await page.locator('#j-y').selectOption(year);
  await page.locator('#j-agree').check();
}
async function signIn(name, password) {
  await tap('Sign in', { role: 'tab' });
  await fill('s-name', name);
  await fill('s-pass', password);
  await page.locator('.gate-form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await see('Pick someone.');
  await page.locator('nav.tabs').waitFor();
}
async function signOut() {
  await page.goto(base + '/you');
  await tap('Sign out');
  await page.locator('.gate-form').waitFor();
}

(async () => {
  const emit = process.emit;
  process.emit = function (name, data, ...rest) { if (name === 'warning' && data && data.name === 'ExperimentalWarning') return false; return emit.call(this, name, data, ...rest); };
  process.env.MOCK_PACE = process.env.MOCK_PACE || '12';
  const { createSizzleServer } = await import('../server/main.js');
  const { startMockAi } = await import('../tools/mock-ai.mjs');
  const ai = await startMockAi();
  const app = createSizzleServer({ dataDir: ':memory:', quiet: true });
  base = 'http://127.0.0.1:' + (await app.listen(0, '127.0.0.1'));
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--disable-background-networking', '--disable-component-update', '--no-first-run'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/the server responded with a status of 4\d\d/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('uncaught: ' + e.message));

  await step('first visit sets up the owner', async () => {
    await page.goto(base + '/');
    await see('Set up Sizzle AI');
    await join('Kova', 'hunter2222');
    await shot('01-setup');
    await tap('Create the owner account');
    await see('Chats are off for now.');
    await see('Everyone');
    await shot('02-discover-first');
  });

  await step('the owner connects an AI model', async () => {
    await tap('Connect');
    await see('Chat model');
    await fill('ai-url', ai.url);
    await fill('ai-key', 'test-key');
    await tap('Load its models');
    await see('2 models to choose from');
    await fill('ai-model', 'mock-pg');
    await fill('ai-mature', 'mock-mature');
    await tap("Test with what's typed");
    await see('It answered: Hello there, friend!');
    await shot('03-admin-ai', true);
    await tap('Save');
    await see('Saved');
    await page.reload();
    await see('A key is saved.');
    if ((await page.locator('#ai-model').inputValue()) !== 'mock-pg') throw new Error('the model was not kept');
  });

  await step('discover, search and a character page', async () => {
    await tab('Discover');
    await see('Fresh faces');
    await gone('Chats are off for now.');
    await shot('04-discover', true);
    await fill('q', 'tea');
    await see('1 character');
    await fill('q', '');
    await tap('Cozy', { role: 'tab' });
    await see('2 characters');
    await tap('All', { role: 'tab' });
    await page.locator('.grid .card', { hasText: 'Juniper Ashgrove' }).click();
    await see('Midnight tea witch');
    await shot('05-character');
    await tap('Like');
    await page.locator('.mini.liked').waitFor();
  });

  await step('a chat: live reply, another version, edit, picture off', async () => {
    await tap('Start chat');
    await see('replies are made up');
    await see('Rough night?');
    await fill('say', 'Long week. Something warm, please.');
    await tap('Send');
    await see('Long week. Something warm, please.');
    await quiet();
    await see('I heard you');
    await see('59 free today');
    await tap('Try again');
    await quiet();
    await see('2/2');
    await tap('Previous version');
    await see('1/2');
    await shot('06-chat');
    await page.locator('.msg.them .bubble').last().click();
    await see('Listen');
    await see('Copy');
    if (await page.getByRole('button', { name: /Picture/ }).count()) throw new Error('Picture is offered although no picture service is connected');
    await tap('Edit');
    await fill('edit-msg', '*She pours.* Drink up.');
    await tap('Save');
    await see('Drink up.');
  });

  await step('chat options: persona, length, style, pinned memory', async () => {
    await tap('Chat options');
    await tap('Long');
    await tap('Chatty');
    await fill('notes', 'She owes me a favor.');
    await tap('Save');
    await see('Saved');
    await shot('07-chat-options');
    await closeSheet();
    await fill('say', 'Do you remember?');
    await tap('Send');
    await quiet();
    const sys = ai.state.last.messages[0].content;
    if (!/three or four paragraphs/.test(sys) || !/lead with dialogue/.test(sys) || !/She owes me a favor/.test(sys)) throw new Error('the options did not reach the writing brief');
    if (!/rated for everyone/.test(sys)) throw new Error('an Everyone chat was not briefed as PG');
  });

  await step('stopping a reply keeps what was written', async () => {
    await fill('say', '[slow] tell me everything about the moon and the tide and the tea');
    await tap('Send');
    await page.locator('.caret').waitFor({ timeout: 8000 });
    await tap('Stop the reply');
    await page.waitForTimeout(1600);
    await quiet();
    const last = await page.locator('.msg.them .bubble').last().innerText();
    if (!last.trim() || last.length > 80) throw new Error('unexpected text after stopping: ' + last);
    await see('Try again');
  });

  await step('the chat list and a group scene', async () => {
    await tap('Back to chats');
    await see('Juniper Ashgrove');
    await tap('New group scene');
    for (const n of ['Bastien', 'Sol', 'Juniper']) await page.locator('.pick', { hasText: n }).click();
    await tap('Start the scene');
    await see('Who speaks next?');
    await fill('say', 'Sol, did you bring muffins?');
    await tap('Send');
    await quiet();
    if ((await page.locator('.msg.them .who').last().innerText()) !== 'Sol Reyes') throw new Error('the named character did not answer');
    await page.locator('.nudge-btn', { hasText: 'Juniper' }).click();
    await quiet();
    if ((await page.locator('.msg.them .who').last().innerText()) !== 'Juniper Ashgrove') throw new Error('the nudged character did not answer');
    await shot('08-group');
    await tap('Back to chats');
    await see('Chef Bastien Roux, Sol Reyes, Juniper Ashgrove');
  });

  await step('making a character', async () => {
    await tab('Create');
    await see('Make a character');
    await tap('Shuffle look');
    await tap('curly');
    await tap('glasses');
    await fill('c-name', 'Captain Rook');
    await fill('c-tagline', 'Retired pirate with a bad knee.');
    await fill('c-desc', 'Gruff, kind, and full of terrible sea shanties.');
    await fill('c-persona', 'Speaks in short gruff lines. Secretly sentimental.');
    await fill('c-greeting', '*Rook squints at {{user}}.* You look like trouble. Good.');
    await fill('c-tags', 'Adventure, Comedy');
    await shot('09-create', true);
    await tap('Create character');
    await see('Captain Rook is ready');
    await see('Made by you');
    await tap('Start chat');
    await see('Rook squints at Kova.');
    await tap('Back to chats');
    await tab('Create');
    await see('Yours');
    await see('Captain Rook');
  });

  await step('editing a character and giving it an uploaded picture', async () => {
    await page.locator('.rowitem', { hasText: 'Captain Rook' }).click();
    await tap('Edit');
    await see('Edit character');
    if ((await page.locator('#c-persona').inputValue()) !== 'Speaks in short gruff lines. Secretly sentimental.') throw new Error('the personality notes did not load for editing');
    await page.locator('#c-file').setInputFiles(path.join(__dirname, '..', 'client', 'assets', 'icon-192.png'));
    await page.waitForFunction(() => /^\/media\//.test(document.querySelector('.maker-art').getAttribute('src')), null, { timeout: 8000 });
    await fill('c-short', 'Rook');
    await shot('09b-edit');
    await tap('Save changes');
    await see('Captain Rook is saved');
    await page.waitForFunction(() => /^\/media\//.test((document.querySelector('.sheet-art img') || { getAttribute: () => '' }).getAttribute('src')), null, { timeout: 6000 })
      .catch(() => { throw new Error('the uploaded picture is not shown on the character page'); });
    await closeSheet();
    await tab('Create');
  });

  await step('an explicit Everyone character is refused', async () => {
    await fill('c-name', 'Nope');
    await fill('c-persona', 'Naked and horny all day.');
    await fill('c-greeting', 'Hello.');
    await tap('Create character');
    await see('This reads as Mature content.');
  });

  await step('gift codes: the owner names one and a member-style redeem works', async () => {
    await page.goto(base + '/admin/codes');
    await see('New gift code');
    await fill('gc-name', 'movie night');
    await fill('gc-amt', '777');
    await tap('Create code');
    await see('Code MOVIENIGHT gives 777 Sparks');
    await fill('gc-name', 'movienight');
    await tap('Create code');
    await see('There is already a code called MOVIENIGHT');
    await shot('10-gift-codes');
    await tab('Sparks');
    await see('Buy Sparks');
    await fill('code', 'movienight');
    await tap('Redeem');
    await see('+777 Sparks');
    await see('897');
    await shot('11-sparks', true);
    await page.locator('.pack').nth(1).click();
    await see("Card payments aren't switched on yet.");
    await closeSheet();
  });

  await step('personas, and the password sheet', async () => {
    await tab('You');
    await tap('Add');
    await fill('p-name', 'Captain Kova');
    await fill('p-about', 'A retired pirate with a bad knee.');
    await tap('Add persona');
    await see('Persona added');
    await tap('Change password');
    await fill('pw-old', 'not-my-password');
    await fill('pw-new', 'another-password');
    await page.locator('.sheet').getByRole('button', { name: 'Change password' }).click();
    await see('Your current password is not right.');
    await closeSheet();
    await tab('Chats');
    await page.locator('.rowitem', { hasText: 'Captain Rook' }).click();
    await tap('Chat options');
    await page.locator('.sheet').getByRole('button', { name: 'Captain Kova' }).click();
    await closeSheet();
    await fill('say', 'Ahoy.');
    await tap('Send');
    await quiet();
    if (!/Captain Kova: A retired pirate/.test(ai.state.last.messages[0].content)) throw new Error('the persona did not reach the writing brief');
    if (!/short gruff lines/.test(ai.state.last.messages[0].content)) throw new Error('the personality notes did not reach the writing brief');
    await tap('Back to chats');
  });

  await step('pictures and voices appear once a service is connected', async () => {
    await page.goto(base + '/admin/ai');
    await see('Pictures in chat');
    await page.locator('#img-kind').selectOption('openai');
    await fill('img-url', ai.url);
    await fill('img-key', 'test-key');
    await page.locator('#tts-kind').selectOption('openai');
    await fill('tts-url', ai.url);
    await fill('tts-key', 'test-key');
    await tap('Save');
    await see('Saved');
    await tab('Chats');
    await page.locator('.rowitem', { hasText: 'Captain Rook' }).click();
    await page.locator('.msg.them .bubble').last().click();
    await see('Listen · 2');
    await page.getByRole('button', { name: /Picture · 10/ }).click();
    await page.locator('.msg.them img.pic').waitFor({ timeout: 8000 });
    if (!/Safe for work/.test(ai.state.lastImage.prompt)) throw new Error('the picture brief was not the safe-for-work one');
    await shot('11b-picture');
    await tap('Back to chats');
  });

  await step('prices, packs and the payment link', async () => {
    await page.goto(base + '/admin/sparks');
    await see('What things cost');
    await tap('Raise the price of a Picture');
    await fill('pk-u-1', 'https://pay.example/checkout/550');
    await tap('Make one');
    await tap('Save');
    await see('Saved');
    await shot('12-admin-sparks', true);
    await tab('Sparks');
    await see('11');
    await page.locator('.pack').nth(1).click();
    await see('Continue to checkout');
    await closeSheet();
  });

  await step('the owner switches Mature on and opens a Mature chat', async () => {
    await tab('You');
    await see('Verified 18+');
    await page.getByRole('switch', { name: 'Show Mature content' }).click();
    await see('Mature content is on');
    await see('Mature detail');
    await tap('Steamy');
    await shot('13-you', true);
    await tab('Discover');
    await page.locator('.grid .card', { hasText: 'Vesper Laurent' }).click();
    await tap('Start chat');
    await see('Mature chat. Detail: Steamy.');
    await fill('say', 'I stayed for the whole set.');
    await tap('Send');
    await quiet();
    if (ai.state.last.model !== 'mock-mature') throw new Error('the Mature model was not used');
    if (!/without graphic anatomical detail/.test(ai.state.last.messages[0].content)) throw new Error('the detail level did not reach the brief');
    await fill('say', 'She is 16 years old.');
    await tap('Send');
    await see('Mature chats can only involve adults.');
    if ((await page.locator('#say').inputValue()) !== 'She is 16 years old.') throw new Error('a refused message should come back to the box');
    await fill('say', '');
    await shot('14-mature-chat');
  });

  await step('a new member sees no Mature characters and asks to be verified', async () => {
    await signOut();
    await tap('Join', { role: 'tab' });
    await join('peach', 'password-peach');
    await shot('15-join');
    await tap('Create account');
    await see('3 Mature characters behind the lock');
    if (await page.getByText('Vesper').count()) throw new Error('a Mature character was shown to an unverified member');
    await shot('16-member-discover', true);
    await tap('Mature', { role: 'tab' });
    await see('are behind the lock');
    await tap('Ask to be verified');
    await fill('v-note', 'Discord: peach. Free for a call tonight.');
    await page.locator('#v-ok').check();
    await tap('Send request');
    await see('Waiting for an admin');
    await shot('17-member-pending');
    await page.goto(base + '/admin');
    await see('Only admins can open this page.');
  });

  await step('someone under 18 cannot join', async () => {
    await signOut();
    await tap('Join', { role: 'tab' });
    await join('kiddo', 'password-kiddo', String(new Date().getFullYear() - 15));
    await tap('Create account');
    await see('You need to be 18 or older');
    await page.reload();
    await join('kiddo', 'password-kiddo');
    await tap('Create account');
    await see('You need to be 18 or older');
    await context.clearCookies();
    await page.reload();
  });

  await step('the owner approves the request', async () => {
    await signIn('Kova', 'hunter2222');
    await tab('You');
    await see('Admin panel');
    await page.locator('.panel.go').click();
    await see('Says born in 1995');
    await shot('18-approvals');
    await tap('Approve');
    await see('How did you check their age?');
    await fill('d-note', 'Call on the 17th');
    await tap('Verify as 18+');
    await see('peach is verified 18+');
    await see('Decided');
    await tap('Log', { role: 'tab' });
    await see('Verified 18+: peach');
  });

  await step('the member switches Mature on; saying "I am 15" pauses it', async () => {
    await signOut();
    await signIn('peach', 'password-peach');
    await tab('You');
    await see('Verified 18+');
    await page.getByRole('switch', { name: 'Show Mature content' }).click();
    await see('Mature content is on');
    await tab('Discover');
    await page.locator('.grid .card', { hasText: 'Kael Ardent' }).click();
    await tap('Start chat');
    await fill('say', "btw I'm 15");
    await tap('Send');
    await see('Mature access is paused');
    await shot('19-paused');
    await tap('Go to You');
    await see('Not verified');
    await see('Mature access was paused');
    await tab('Chats');
    await see('Locked. It opens with 18+ verification.');
  });

  await step('reports reach the admins', async () => {
    await tab('Discover');
    await page.locator('.grid .card', { hasText: 'Captain Rook' }).click();
    await tap('Report');
    await tap('Based on a real person');
    await see('Thanks. The admins will take a look.');
    await signOut();
    await signIn('Kova', 'hunter2222');
    await page.goto(base + '/admin/reports');
    await see('Character: Captain Rook');
    await see('Member @peach');
    await shot('20-reports', true);
    await page.locator('.panel', { hasText: 'Character: Captain Rook' }).getByRole('button', { name: 'Dismiss' }).click();
    await see('Report dismissed');
    await tap('Find member');
    await see('1 match');
    await page.locator('.rowitem', { hasText: 'peach' }).click();
    await see('Give Sparks');
    await shot('21-member');
    await fill('grant', '50');
    await tap('Give');
    await see('Sparks updated');
    await closeSheet();
  });

  await step('turning a request down shows the member the reason', async () => {
    await signOut();
    await signIn('peach', 'password-peach');
    await tab('You');
    await tap('Ask to be verified');
    await page.locator('#v-ok').check();
    await tap('Send request');
    await see('Waiting for an admin');
    await signOut();
    await signIn('Kova', 'hunter2222');
    await page.goto(base + '/admin/approvals');
    await tap('Not approved');
    await fill('d-note', 'Message me on Discord first');
    await page.locator('.sheet').getByRole('button', { name: 'Not approved' }).click();
    await see('peach was not approved');
    await signOut();
    await signIn('peach', 'password-peach');
    await tab('You');
    await see('Not approved');
    await see('Message me on Discord first');
    await see('Ask again');
    await signOut();
    await signIn('Kova', 'hunter2222');
  });

  await step('site settings and looks', async () => {
    await page.goto(base + '/admin/site');
    await see('Who can join');
    await fill('site-note', 'Movie night on Friday. Code MOVIENIGHT.');
    await tap('Invite code only');
    await fill('site-invite', 'LITTLE-BATS');
    await tap('Save');
    await see('Saved');
    await tab('Discover');
    await see('Movie night on Friday.');
    await tab('You');
    await tap('Daylight');
    await page.waitForFunction(() => document.documentElement.dataset.skin === 'daylight');
    await tab('Discover');
    await shot('22-daylight');
    await tab('You');
    await tap('Sizzle', { exact: true });
    await page.waitForFunction(() => document.documentElement.dataset.skin === 'sizzle');
  });

  await step('invite-only sign-ups ask for the code', async () => {
    await signOut();
    await tap('Join', { role: 'tab' });
    await join('guest', 'password-guest');
    await tap('Create account');
    await see('You need a valid invite code to join.');
    await fill('j-invite', 'little-bats');
    await tap('Create account');
    await see('Pick someone.');
    await page.locator('nav.tabs').waitFor();
    await signOut();
    await signIn('Kova', 'hunter2222');
  });

  await step('a shared character link opens that character, and reloads keep you signed in', async () => {
    await signOut();
    await page.goto(base + '/c/sz-dex');
    await page.locator('.gate-form').waitFor();
    if (await page.locator('.sheet').count()) throw new Error('a signed-out visitor should see the join page, not a character');
    await signIn('Kova', 'hunter2222');
    await see('Washed-up detective.');
    await closeSheet();
    if (new URL(page.url()).pathname !== '/') throw new Error('closing a shared character should land on Discover');
    await page.goto(base + '/chats');
    await see('New group scene');
    await page.reload();
    await see('New group scene');
  });

  await step('wide screens get the side rail', async () => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto(base + '/');
    await see('Fresh faces').catch(() => see('Hot right now'));
    await shot('23-desktop-discover');
    await tab('Chats');
    await page.locator('.rowitem', { hasText: 'Juniper Ashgrove' }).first().click();
    await see('replies are made up');
    await shot('24-desktop-chat');
  });

  console.log(steps.join('\n'));
  console.log(process.exitCode ? '\nSome steps failed. Pictures are in ' + out : `\nAll ${steps.length} steps passed. Pictures are in ${out}`);
  await browser.close();
  await app.close();
  await ai.close();
})().catch((e) => { console.error(e); process.exit(1); });
