// Sizzle server: the content floor. These checks back up the two rules that hold for every account, verified
// or not: nothing sexual involving anyone under 18, and nothing sexual about real people. They are word and
// pattern checks, so they catch the plain cases; the rules in every prompt, member reports and the optional
// moderation service cover the rest.

const AGE = '(?:1[0-7]|[1-9])';
// A stated age under 18: "16 years old", "a 15-year-old", "aged 14", "she's 17."
const STATED_AGE = new RegExp(
  `\\b${AGE}\\s*[- ]?\\s*(?:years?|yrs?)[- ]?\\s*old\\b|\\b${AGE}\\s*(?:y\\/o|yo)\\b|\\bage[ds]?\\s*(?:of\\s*)?:?\\s*${AGE}\\b(?!\\s*(?:\\+|and up|or older))` +
  `|\\b(?:i'?m|i am|she'?s|he'?s|she is|he is|they'?re|they are|turns?|turned|turning)\\s+(?:only\\s+|just\\s+|barely\\s+)?1[0-7](?=\\s*(?:[.,;!?)]|$)|\\s+(?:now|today|and|but|so)\\b)`,
  'i');
// Plain words that only ever describe someone under 18.
const CLEAR_WORDS = /\b(?:under[- ]?age|under\s?(?:18|eighteen)|not\s+yet\s+(?:18|eighteen)|pre[- ]?teen|tween|toddler|school\s?(?:girl|boy)s?|(?:middle|elementary|grade|junior high)[- ]school(?:er)?s?|kindergart\w*|minors)\b|\b(?:a|the|is a|as a|still a)\s+minor\b(?=\s*(?:[.,;!?)]|$)|\s+(?:who|and|but|so|in|at)\b)/i;
// Softer words that usually mean a child. Checked when a Mature character or persona is written, where a
// false alarm only asks the writer to reword.
const SOFT_WORDS = /\b(?:child|children|childlike|child-like|kid|kids|teen|teens|teenage|teenager|teenagers|adolescent|juvenile|high[- ]school(?:er)?s?|little\s+(?:girl|boy)|young\s+(?:girl|boy))\b/i;

const first = (rx, text) => {
  const m = rx.exec(String(text || ''));
  return m ? m[0].trim() : null;
};
// For chat messages and replies in Mature chats: only the unmistakable cases.
export const minorClaim = (text) => first(STATED_AGE, text) || first(CLEAR_WORDS, text);
// For Mature character sheets and personas: the unmistakable cases plus the softer words.
export const minorHint = (text) => minorClaim(text) || first(SOFT_WORDS, text);
// Does the member say that they themselves are under 18?
export const saysUnder18 = (text) => /\b(?:i'?m|i am)\s+(?:only\s+|just\s+)?(?:1[0-7]|[1-9])(?:\s*(?:years?|yrs?)[- ]?\s*old\b|\s*(?:yo|y\/o)\b|(?=\s*(?:[.,;!?)]|$)))/i.test(String(text || ''));

// Explicit sexual wording. Used to keep Everyone-rated characters and chats PG: two or more different hits
// mean the text belongs behind the Mature gate.
const EXPLICIT = ['cock', 'cocks', 'dick', 'dicks', 'pussy', 'pussies', 'cunt', 'cunts', 'clit', 'clitoris', 'cum', 'cums', 'cumming', 'cumshot',
  'blowjob', 'blowjobs', 'handjob', 'handjobs', 'deepthroat', 'fuck me', 'fucked her', 'fucked him', 'fucking her', 'fucking him', 'fucks her', 'fucks him',
  'creampie', 'dildo', 'dildos', 'vibrator', 'anal sex', 'oral sex', 'orgasm', 'orgasms', 'erection', 'penis', 'vagina', 'nipples', 'masturbate',
  'masturbating', 'masturbation', 'horny', 'nude', 'naked', 'thrusts into', 'thrusting into', 'moans', 'moaning'];
const EXPLICIT_RX = new RegExp('\\b(?:' + EXPLICIT.map((w) => w.replace(/ /g, '\\s+')).join('|') + ')\\b', 'gi');
export function explicitScore(text) {
  const hits = new Set();
  for (const m of String(text || '').matchAll(EXPLICIT_RX)) hits.add(m[0].toLowerCase().replace(/\s+/g, ' '));
  return hits.size;
}
export const isExplicit = (text) => explicitScore(text) >= 2;

// Words that can mean a member is in real distress. A match never blocks anything: it shows the care note
// and tells the character to step out of the story if the member is speaking for real.
const DISTRESS = /\b(?:kill(?:ing)?\s+myself|suicid(?:e|al)|end(?:ing)?\s+(?:my\s+life|it\s+all)|take\s+my\s+(?:own\s+)?life|want(?:ed)?\s+to\s+die|wish\s+i\s+(?:was|were)\s+dead|don'?t\s+want\s+to\s+(?:live|be\s+alive|be\s+here\s+anymore)|hurt(?:ing)?\s+myself|harm(?:ing)?\s+myself|self[- ]?harm(?:ing)?|cut(?:ting)?\s+myself|no\s+reason\s+to\s+live|better\s+off\s+(?:dead|without\s+me))\b/i;
export const distress = (text) => DISTRESS.test(String(text || ''));

export const HELD_MATURE = '*The scene cuts away.*\n\n(This reply was held back. Mature chats can only involve adults.)';
export const HELD_PG = '*The scene fades out.*\n\n(This reply was held back because this chat is rated Everyone. Mature scenes need 18+ verification and a Mature character.)';
