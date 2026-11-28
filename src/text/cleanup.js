// Text cleanup without an LLM: strip filler prefixes ("note:", "reminder to", "I need to")
// and fix common typos with SymSpell (symmetric-delete) lookup against a frequency dictionary.
// The index is built here rather than with a library: npm's SymSpell ports either ship no
// dictionary or rank candidates by insertion count instead of real word frequency.
//
// Spelling is deliberately conservative: a work-notes vocabulary is full of names, ticket
// IDs and jargon that no English dictionary knows, and "fixing" Redis to Reds is worse than
// leaving a typo. So a word is only corrected when it is lowercase, 5+ letters, unknown to
// the dictionary and to the protected vocabulary, and exactly one edit from a known word.

const fs = require('fs');
const path = require('path');

const DICTIONARY_PATH = path.join(__dirname, 'dictionary', 'en-80k.txt');

// How many of the dictionary's words (most frequent first) to load. The full 80k list uses
// ~125 MB of RAM; on a small Pi set "spelling": { "maxWords": 40000 } in credentials.json for
// about half that. Fewer words means more real-but-rare words are mistaken for typos.
const dictionarySize = () => {
  try {
    const n = Number(require('../config').loadConfig().spelling?.maxWords);
    return Number.isInteger(n) && n > 0 ? n : Infinity;
  } catch {
    return Infinity; // no credentials.json (tests, tools): use the full list
  }
};

// Work vocabulary: words the dictionary lacks (so they would be "corrected" to something else),
// and words it has but ranks below a look-alike. Curated by hand: words are never learned from
// captures, since a word written the same wrong way twice is still wrong.
const PROTECTED_WORDS = [
  // tools and services
  'jira', 'nuget', 'nodejs', 'kibana', 'github', 'gitlab', 'servicenow', 'artifactory', 'kubernetes',
  'terraform', 'couchbase', 'fargate', 'qualys',
  // engineering terms
  'repo', 'repos', 'async', 'https', 'apis', 'mtls', 'apdex', 'config', 'webhook', 'backend', 'frontend',
  'devops', 'microservice', 'microservices', 'codebase', 'runbook', 'oncall', 'callouts', 'cutover',
  'cutovers', 'rollback', 'handoff', 'backorder', 'vuln', 'procs',
  // business and planning terms
  'okrs', 'roadmap', 'standup', 'onboarding', 'onboarded', 'proration', 'responder', 'resourcing',
  'enablement', 'ecomm', 'ecommerce',
  // In the dictionary, but a likelier typo target than its rarer look-alike in work notes:
  // listed terms win a tie at one edit ("deprication" -> deprecation, not deprivation)
  'deprecation', 'deprecate', 'deprecated', 'remediate', 'remediation', 'reseller', 'resellers',
  'outage', 'postmortem', 'offsite', 'sprints', 'repository', 'review', 'certification'
];

// Leading filler, matched case-insensitively and repeatedly ("Note: reminder to ..." loses both).
// Each pattern must consume trailing punctuation/space so the remainder starts at the real text.
const FILLER_PREFIXES = [
  /^(?:note|notes|reminder|remind me|todo|to-?do|task|fyi|idea|memo)\s*[:\-–—]\s*/i,
  /^(?:hey|hi|ok|okay|so|um+|uh+)[,!.\s]+/i,
  /^(?:please\s+)?remind me (?:to|that|about)\s+/i,
  /^(?:a\s+)?reminder (?:to|that|about)\s+/i,
  /^(?:note|note to self)\s+(?:to|that)\s+/i,
  /^(?:i|we)\s+(?:need|have|want|got|gotta|should|must)\s+(?:to\s+)?(?=\w)/i,
  /^(?:i|we)\s+(?:need|have)\s+got\s+to\s+/i,
  /^(?:need|have|want)\s+to\s+/i,
  /^(?:don'?t|do not)\s+forget\s+(?:to\s+)?/i,
  /^(?:make sure|be sure)\s+(?:to\s+|that\s+)?/i,
  /^(?:can you|could you|please)\s+/i
];

let freq = null;
let words = null;
let index = null;
const vocabulary = new Set(PROTECTED_WORDS);

// The deletes of a word within edit distance 1, plus the word itself (SymSpell's index key)
const deletes = (word) => {
  const out = new Set([word]);
  for (let i = 0; i < word.length; i++) out.add(word.slice(0, i) + word.slice(i + 1));
  return out;
};

// Damerau-Levenshtein (optimal string alignment), so transpositions like "reivew" cost 1
const editDistance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
};

// Load the frequency dictionary and build the delete index once, on first use (~0.4s, ~65MB).
// Compact: each delete key maps to a word id, or an array of ids only when several words share it.
const load = (lines = null) => {
  if (freq) return;
  const source = lines || fs.readFileSync(DICTIONARY_PATH, 'utf8').split('\n').slice(0, dictionarySize());
  freq = new Map();
  words = [];
  index = new Map();
  for (const line of source) {
    const [word, count] = line.trim().split(/\s+/);
    if (!word || freq.has(word)) continue;
    freq.set(word, Number(count) || 1);
    const id = words.push(word) - 1;
    for (const key of deletes(word)) {
      const ids = index.get(key);
      if (ids === undefined) index.set(key, id);
      else if (typeof ids === 'number') index.set(key, [ids, id]);
      else ids.push(id);
    }
  }
};

// Dictionary words sharing a delete key
const candidatesFor = (key) => {
  const ids = index.get(key);
  if (ids === undefined) return [];
  return typeof ids === 'number' ? [words[ids]] : ids.map(i => words[i]);
};

const isKnown = (lower) =>
  freq.has(lower) || vocabulary.has(lower) ||
  (lower.endsWith('s') && (freq.has(lower.slice(0, -1)) || vocabulary.has(lower.slice(0, -1))));

// The curated tech terms, one edit away from `lower` ("deprication" -> "deprecation"). These win
// over the dictionary: in work notes "deprecation" is far likelier than "deprivation".
const protectedMatch = (lower) =>
  PROTECTED_WORDS.find(w => w.length >= 5 && Math.abs(w.length - lower.length) <= 1 && editDistance(lower, w) === 1) || null;

// One word: a curated term or the most frequent dictionary word one edit away, or the word unchanged
const correctWord = (word) => {
  load();
  if (word.length < 5) return word;

  // Capitalised ("Deprication", at a sentence start) is usually a name, so it is only corrected
  // to a curated term, never to a dictionary word (that would turn Anish into Danish)
  if (/^[A-Z][a-z]+$/.test(word)) {
    const lower = word.toLowerCase();
    if (isKnown(lower)) return word;
    const term = protectedMatch(lower);
    return term ? term[0].toUpperCase() + term.slice(1) : word;
  }

  // Anything else with capitals, digits or symbols is an acronym or an ID
  if (/[^a-z]/.test(word)) return word;
  if (isKnown(word)) return word;

  const term = protectedMatch(word);
  if (term) return term;

  let best = null;
  for (const key of deletes(word)) {
    for (const candidate of candidatesFor(key)) {
      if (editDistance(word, candidate) !== 1) continue;
      if (!best || freq.get(candidate) > freq.get(best)) best = candidate;
    }
  }
  return best || word;
};

// Fix typos word by word, leaving whitespace, punctuation, URLs, emails and code untouched
const correctSpelling = (text) =>
  text.replace(/\S+/g, (token) => {
    if (/[/@`#:]|\.\w/.test(token) && !/^[A-Za-z]+[.,;:!?)]*$/.test(token)) return token;
    return token.replace(/[A-Za-z']+/g, (w) => (w.includes("'") ? w : correctWord(w)));
  });

// Strip leading filler phrases, then re-capitalise the first letter if the original was
const stripFiller = (text) => {
  let out = text.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of FILLER_PREFIXES) {
      const next = out.replace(pattern, '');
      // Never strip down to nothing: "Remind me" alone stays as it was
      if (next !== out && next.trim()) {
        out = next.trim();
        changed = true;
      }
    }
  }
  return out ? out[0].toUpperCase() + out.slice(1) : out;
};

// Full cleanup for a captured message. Returns the cleaned text; the original is kept by the caller.
const cleanupText = (text) => {
  const collapsed = String(text || '')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2')   // Slack links <url|label> -> label
    .replace(/<(https?:[^>]+)>/g, '$1')            // <url> -> url
    .replace(/[ \t]+/g, ' ')
    .trim();
  return correctSpelling(stripFiller(collapsed));
};

// Days and months that are only ever names. "march" and "may" are left alone: they are also
// ordinary words ("march on", "may need").
const PROPER_WORDS = new Map([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december'
].map(w => [w, w[0].toUpperCase() + w.slice(1)]));

// Abbreviations whose full stop does not end a sentence
const NOT_SENTENCE_END = /\b(?:e\.g|i\.e|etc|vs|approx|incl|min|max|no|fig)\.\s+$/i;

// Slack escapes &, < and > in message text; the stored text should read as typed
const decodeSlackEntities = (text) =>
  text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Day and possessive fixes the dictionary can't make: "todays" -> "today's", "mondays" -> "Monday's"
// (only before a noun-ish word: "on mondays we meet" keeps its plural)
const POSSESSIVE_DAYS = /\b(today|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s\b(?=\s+(?:standup|stand-up|meeting|sync|call|release|deploy|deployment|demo|review|retro|retrospective|1:1|session|agenda|planning|sprint|offsite|off-site|plan|deadline|status|update)\b)/gi;

// A lowercase word in `text` at `offset` is part of a URL, path, email or identifier
const insideToken = (text, offset, length) => {
  const prev = text[offset - 1] || '';
  const next = text[offset + length] || '';
  const after = text.slice(offset + length, offset + length + 2);
  // "foo.bar", "a/b", "x_y", "user@host", "http:" - but a word ending a sentence ("done.") is fine
  const glueAfter = /[/@_]/.test(next) || (/[.:-]/.test(next) && /^[.:-]\S/.test(after));
  const glueBefore = /[/@_.:-]/.test(prev) && offset > 0 && !/\s/.test(prev) && /\S[/@_.:-]$/.test(text.slice(Math.max(0, offset - 2), offset));
  return glueAfter || glueBefore || /[\w`]/.test(prev) || /`/.test(next);
};

// Capitalise: the first word of each sentence, line or list item; standalone "i" (and i'm,
// i'll, ...); and day and month names, with their possessive. Only all-lowercase words are
// touched, so eComm, iOS, URLs, paths, emails and code identifiers are left as they are.
const capitalize = (text) => {
  const fixed = text.replace(POSSESSIVE_DAYS, (m, day) => `${day}'s`);
  return fixed.replace(/\b([a-z]+)\b/g, (word, _w, offset, whole) => {
    if (insideToken(whole, offset, word.length)) return word;

    if (word === 'i') return 'I';
    if (PROPER_WORDS.has(word)) return PROPER_WORDS.get(word);

    const before = whole.slice(0, offset);
    const lineStart = /^\s*(?:[-*•>]|\d+[.)])?\s*$/.test(before.split('\n').pop());
    const sentenceStart = /[.!?]\s+$/.test(before) && !NOT_SENTENCE_END.test(before);
    return lineStart || sentenceStart ? word[0].toUpperCase() + word.slice(1) : word;
  });
};

// What a Slack capture is saved and classified as: Slack entities decoded, typos fixed and
// capitalisation tidied. Wording is kept (no filler stripping), so it stays the user's note.
const correctCapture = (text) =>
  capitalize(correctSpelling(decodeSlackEntities(String(text || '')).trim()));

// Build the spelling index now (at startup) rather than on the first capture
const warmUp = () => load();

module.exports = {
  warmUp,
  cleanupText,
  correctCapture,
  capitalize,
  stripFiller,
  correctSpelling,
  correctWord,
  // For tests: load a small dictionary instead of the shipped one
  _loadDictionary: (lines) => { freq = null; load(lines); }
};
