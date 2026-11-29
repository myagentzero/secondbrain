// Turn a Slack capture into a filed record without a cloud LLM:
//   1. cleanupText    - strip filler prefixes, fix common typos (src/text/cleanup.js)
//   2. parseDueDate   - natural-language due date with chrono-node (src/text/dates.js)
//   3. classifyLocal  - admin / projects / people from the fine-tuned local model (src/llm/local.js)
//   4. buildRecord    - the destination's fields, by rule
//
// The return shape is what the Slack handlers already used from the Claude version.

const { cleanupText } = require('../text/cleanup');
const { parseDueDate, removeDatePhrase } = require('../text/dates');
const { classifyLocal } = require('../llm/local');

const NAME_LIMIT = 100;

// Names that open a note about a person: "Talk to Ketaki about ...", "1:1 with Anish ..."
const PERSON_PATTERNS = [
  /\b(?:talk|speak|chat|sync|meet|meeting|catch up|1:1|one on one|check in|follow up)\s+(?:to|with)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)/,
  /\b(?:ask|tell|email|ping|call|thank|remind)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)\b/,
  /\bwith\s+([A-Z][a-zA-Z'-]+)\b/,
  /^([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)\s+(?:said|mentioned|asked|is|was|will|wants|thinks|told)\b/,
  /^(?:confirm|make sure|check that|check if|ensure)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)?)\s+(?:is|was|has|will|can)\b/
];

// Capitalised words that start sentences or name things, not people
const NOT_NAMES = new Set([
  'I', 'The', 'A', 'An', 'Team', 'Teams', 'Jira', 'Slack', 'Notion', 'Google', 'AWS', 'Monday', 'Tuesday',
  'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Security', 'Pricing', 'Catalog', 'Product',
  'Engineering', 'Legal', 'Finance', 'HR', 'IT', 'Ops', 'Leadership', 'Everyone', 'All'
]);

// Short title: the first sentence or line, trimmed to a word boundary
const toName = (text) => {
  const first = text.split(/\n|(?<=[.!?])\s/)[0].replace(/[.!?:;,\s]+$/, '').trim() || text.trim();
  if (first.length <= NAME_LIMIT) return first;
  const cut = first.slice(0, NAME_LIMIT);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : NAME_LIMIT).trim()}…`;
};

// The person a people-note is about, or null
const extractPersonName = (text) => {
  // The verbs are lowercase in the patterns; a sentence-initial "Talk to" should match too.
  // Names stay case-sensitive, which is what tells "Ketaki" from "the team".
  const lowered = text.replace(/(^|[.!?]\s+)([A-Z])(?=[a-z])/g, (m, lead, c) => lead + c.toLowerCase());
  for (const pattern of PERSON_PATTERNS) {
    // The subject pattern ("Joe will lead") needs the original capital letter
    const match = (pattern.source.startsWith('^([A-Z]') ? text : lowered).match(pattern);
    const name = match?.[1]?.trim();
    if (name && !NOT_NAMES.has(name.split(' ')[0])) return name;
  }
  return null;
};

// Destination fields, by rule. Field names match fileToDestination in src/slack/handlers.js.
const buildRecord = (destination, cleaned, original, due) => {
  const title = toName(removeDatePhrase(cleaned, due));
  const detail = cleaned !== title ? cleaned : null;

  switch (destination) {
    case 'people': {
      const person = extractPersonName(cleaned);
      return {
        // An unnamed person-note keeps its title so it isn't lost under "Untitled"
        name: person || title,
        context: person ? null : detail,
        followUps: person ? cleaned : null,
        tags: []
      };
    }
    case 'projects':
      return { name: title, nextAction: cleaned, dueDate: due?.date || null, notes: original !== cleaned ? original : null, tags: [] };
    case 'admin':
    default:
      return { name: title, notes: detail, dueDate: due?.date || null };
  }
};

// Full pipeline for a new capture. `status` is always Backlog: the daily run makes records Active.
const categorizeMessage = async (text, { now = new Date(), classify = classifyLocal } = {}) => {
  const cleaned = cleanupText(text) || String(text || '').trim();
  const due = parseDueDate(cleaned, now);
  const result = await classify(cleaned);

  if (!result) {
    return {
      destination: 'needs_review',
      confidence: 0,
      name: toName(cleaned),
      cleanedText: cleaned,
      dueDate: due?.date || null,
      reason: 'local model unavailable'
    };
  }

  return {
    destination: result.destination,
    confidence: result.confidence,
    probabilities: result.probabilities,
    status: 'Backlog',
    cleanedText: cleaned,
    dueDate: due?.date || null,
    ...buildRecord(result.destination, cleaned, String(text || '').trim(), due)
  };
};

// A one-word "fix" reply has already chosen the category; only the fields need building
const reclassifyMessage = async (text, newCategory, currentStatus, { now = new Date() } = {}) => {
  const cleaned = cleanupText(text) || String(text || '').trim();
  const due = parseDueDate(cleaned, now);
  return {
    destination: newCategory,
    confidence: 1,
    status: currentStatus || 'Backlog',
    cleanedText: cleaned,
    dueDate: due?.date || null,
    ...buildRecord(newCategory, cleaned, String(text || '').trim(), due)
  };
};

module.exports = { categorizeMessage, reclassifyMessage, buildRecord, extractPersonName, toName };
