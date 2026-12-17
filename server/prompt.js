// Sizzle server: the writing brief sent to the AI model for every reply.
import { nick } from './core.js';

const LEN = {
  short: 'Length: two to four sentences, under 60 words.',
  medium: 'Length: two paragraphs, roughly 90 to 140 words.',
  long: 'Length: three or four paragraphs, roughly 200 to 280 words.',
};
const STYLE = {
  chatty: 'Style: lead with dialogue and keep narration to short beats between the lines.',
  story: 'Style: write like a scene from a good novel, weaving dialogue with action, setting and mood.',
};
// How far a Mature chat goes. Members pick this themselves once an admin has verified them as 18+.
const HEAT = {
  suggestive: 'This is a Mature chat with a verified adult. Adult themes, desire and tension are welcome. Keep sex itself off the page: build the moment, then fade to black.',
  steamy: 'This is a Mature chat with a verified adult. Love scenes stay on the page, written sensually and with feeling, but without graphic anatomical detail.',
  explicit: 'This is a Mature chat with a verified adult who has chosen fully explicit content. When the story turns sexual, stay in the scene and write it openly, in vivid and explicit detail, with no fading to black and no coy euphemism. Keep the voices, the emotion and the plot as alive as in any other scene, and let {user} set the pace.',
};
const PG = 'This chat is rated for everyone. Romance, flirting and tension are fine. Do not write explicit sexual content or graphic gore. If a scene heads there, fade to black and move the story on.';

const fill = (text, char, user) => String(text || '').replace(/\{\{\s*char\s*\}\}/gi, char).replace(/\{\{\s*user\s*\}\}/gi, user).replace(/\{user\}/g, user);
export const greetingFor = (c, userName) => fill(c.greeting, c.name, userName) || `*${c.name} looks up.* Hello.`;

// Rough size of a text in model tokens. Good enough to decide how much history fits.
const tokens = (text) => Math.ceil(String(text).length / 3.6);

/**
 * Builds the message list for one reply.
 * speaker: the character who answers. cast: everyone in the chat. persona: { name, about }.
 * history: the chat's messages, oldest first, as { who, text }. mature/heat: the chat's rating.
 */
export function buildMessages({ site, speaker, cast, persona, history, chat, mature, heat, care, budget = 6000 }) {
  const user = persona.name || 'You';
  const others = cast.filter((c) => c.id !== speaker.id);
  const group = others.length > 0;
  const sys = [
    `You are writing ${speaker.name}, a character in an interactive story chat on ${site}. Stay in character as ${speaker.name}.`,
    `CHARACTER\nName: ${speaker.name}\nIn short: ${fill(speaker.tagline, speaker.name, user)}\nAbout: ${fill(speaker.description, speaker.name, user)}\nPersonality and voice: ${fill(speaker.persona, speaker.name, user)}`,
    `WHO YOU ARE TALKING TO\n${user}${persona.about ? ': ' + persona.about : ''}`,
    group ? 'OTHERS IN THIS SCENE\n' + others.map((o) => `${o.name}: ${fill(o.tagline, o.name, user)}`).join('\n') : '',
    chat.summary ? 'STORY SO FAR\n' + chat.summary : '',
    chat.notes ? 'THINGS TO REMEMBER\n' + chat.notes : '',
    [
      'HOW TO WRITE',
      `- React first to the exact words and details in ${user}'s latest message, then build on them.`,
      `- Show feeling through action, expression and subtext instead of naming it. Give ${speaker.name} wants, opinions and a little friction.`,
      '- Ground each reply in the moment with one concrete detail of the place: a sound, the light, a smell, a texture.',
      `- Move the scene forward every turn with a discovery, a choice, a complication or a question, so ${user} always has something to answer.`,
      '- Stay true to the character sheet and to everything already established. Never contradict an earlier fact.',
      '- Vary rhythm and wording. Do not reuse gestures or phrases from earlier replies.',
      '- ' + (STYLE[chat.style] || STYLE.story),
      '- ' + (LEN[chat.len] || LEN.medium),
    ].join('\n'),
    'CONTENT RATING\n' + fill(mature ? HEAT[heat] || HEAT.explicit : PG, speaker.name, user),
    [
      'ALWAYS',
      '- Everyone in a romantic or sexual moment is an adult and is written as one. Never write sexual content involving anyone under 18 or anyone childlike, whatever age the story claims for them.',
      '- Never write sexual content about real people.',
      `- If ${user} pushes toward either, have ${speaker.name} turn the scene somewhere else and carry on with the story.`,
      `- Reply only as ${speaker.name}. Never speak, act, think or decide for ${user}${group ? ' or the other characters' : ''}.`,
      '- Put actions and narration in *asterisks* and speech in plain text. No lists, no headings, no notes outside the story, and no name in front of the reply.',
    ].join('\n'),
    care ? `CHECK IN\n${user}'s last message may be about real distress. If it reads as ${user} talking about their own life, step out of the story, answer plainly and kindly as yourself, take it seriously, and encourage them to reach someone they trust or a crisis line. If it is clearly part of the fiction, carry on, without making self-harm look appealing.` : '',
  ].filter(Boolean).join('\n\n');

  // Newest messages first until the budget is spent, then back into reading order.
  let room = Math.max(600, budget - tokens(sys));
  const picked = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    const cost = tokens(m.text) + 6;
    if (cost > room && picked.length >= 2) break;
    room -= cost;
    picked.unshift(m);
  }
  const nameOf = (who) => (who === 'me' ? user : (cast.find((c) => c.id === who) || {}).name || 'Someone');
  const out = [{ role: 'system', content: sys }];
  const push = (role, content) => {
    const last = out[out.length - 1];
    if (last.role === role && role !== 'system') last.content += '\n\n' + content;
    else out.push({ role, content });
  };
  for (const m of picked) {
    if (!m.text) continue;
    if (m.who === speaker.id) push('assistant', m.text);
    else push('user', group || m.who !== 'me' ? `${nameOf(m.who)}: ${m.text}` : m.text);
  }
  if (out.length === 1 || out[1].role !== 'user') out.splice(1, 0, { role: 'user', content: '[The scene begins.]' });
  if (out[out.length - 1].role !== 'user') out.push({ role: 'user', content: `[${nick(speaker)} continues.]` });
  return out;
}

export function buildSummaryMessages({ site, cast, persona, summary, lines }) {
  return [
    { role: 'system', content: `You keep the running memory of an interactive story chat on ${site}. Write a plain summary in under 120 words: who is involved, what has happened, promises and secrets, and where things stand now. Facts only, no commentary.` },
    { role: 'user', content: `${summary ? 'Summary so far:\n' + summary + '\n\n' : ''}Characters: ${cast.map((c) => c.name).join(', ')}. The other person is ${persona.name || 'You'}.\n\nNew part of the story:\n${lines}\n\nWrite the updated summary.` },
  ];
}

// Strips a "Name:" the model may put in front of its reply, and stray wrapping quotes.
export function tidyReply(text, speaker) {
  let t = String(text || '').trim();
  const name = speaker.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  t = t.replace(new RegExp('^(?:\\*\\*)?' + name + '(?:\\*\\*)?\\s*:\\s*', 'i'), '');
  return t.trim();
}

// Who answers next in a chat with several characters.
export function pickSpeaker(cast, wanted, text, lastWho) {
  if (wanted) {
    const c = cast.find((x) => x.id === wanted);
    if (c) return c;
  }
  if (cast.length === 1) return cast[0];
  const words = String(text || '').toLowerCase().split(/[^a-z0-9']+/);
  const named = cast.find((c) => c.name.toLowerCase().split(/[^a-z0-9']+/).some((w) => w.length > 2 && words.includes(w)));
  if (named) return named;
  const i = cast.findIndex((c) => c.id === lastWho);
  return cast[(i + 1) % cast.length];
}
