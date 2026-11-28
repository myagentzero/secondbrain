// Natural-language due dates with chrono-node, no LLM.
//
// Only phrases that pin down a day count: "09/04/2026", "Friday", "tomorrow", "next week",
// "in 2 weeks", "end of month". A bare time ("at 3pm") or a part of day ("Morning") is ignored,
// since chrono would otherwise guess today's date for it.

const chrono = require('chrono-node');
const { phoenixDate } = require('../time');

const TIMEZONE = 'America/Phoenix';

// Words that introduce a date and should leave the title with it: "submit X before 9/4" -> "submit X"
const LEAD_IN = /\s*(?:\b(?:by|before|on|for|due|due on|due by|until|no later than|deadline|morning of|afternoon of|evening of|end of day)\s*)?$/i;

// "of 11-20" / "by 7-27": chrono only reads M/D with a slash. Rewritten only after a date word,
// so ticket IDs (EP-93098) and ranges ("2-3 days") are left alone. Same length, so indexes still line up.
const DASH_DATE = /\b(of|on|by|before|due|until)\s+(1[0-2]|0?[1-9])-(3[01]|[12]\d|0?[1-9])\b(?!\s*(?:days?|weeks?|hours?|months?|people|times))/gi;

// YYYY-MM-DD in Phoenix time
const toPhoenixDate = (date) => phoenixDate(date);

const pinsDay = (result) => result.start.isCertain('day') || result.start.isCertain('weekday');

// Ranges like "2-3 days" read as "3 days" to chrono; a range is not a due date
const RANGE_BEFORE = /\d+\s*[-–]\s*$/;

// chrono's own result for "Morning of 11/20" starts at "Morning" and takes the part of day as
// certain; the date inside it is what counts. Re-parse the result's text from its first digit.
const dayResult = (result, now) => {
  if (pinsDay(result)) return result;
  const offset = result.text.search(/\d/);
  if (offset <= 0) return null;
  const inner = chrono.casual.parse(result.text.slice(offset), { instant: now, timezone: TIMEZONE }, { forwardDate: true })[0];
  if (!inner || !pinsDay(inner)) return null;
  inner.index += result.index + offset;
  return inner;
};

// The first day-specific date in `text`, or null.
// Returns { date: 'YYYY-MM-DD', matched: <the phrase>, index, length }.
const parseDueDate = (text, now = new Date()) => {
  const source = String(text || '');
  const normalized = source.replace(DASH_DATE, (m, word, mo, d) => `${word}${m.slice(word.length, m.length - mo.length - d.length - 1)}${mo}/${d}`);
  const results = chrono.casual.parse(normalized, { instant: now, timezone: TIMEZONE }, { forwardDate: true });
  for (const result of results) {
    if (RANGE_BEFORE.test(normalized.slice(0, result.index))) continue;
    const hit = dayResult(result, now);
    if (!hit) continue;
    // chrono keeps a trailing comma in "Tuesday,"; leave punctuation in the text
    const length = hit.text.replace(/[\s,;.]+$/, '').length;
    return { date: toPhoenixDate(hit.start.date()), matched: source.slice(hit.index, hit.index + length), index: hit.index, length };
  }
  return null;
};

// `text` without a trailing due-date phrase (and the "by"/"before"/"on" in front of it).
// A date in the middle of a sentence stays: cutting it out leaves "book a desk for, then ...".
const removeDatePhrase = (text, due) => {
  if (!due) return text;
  const after = text.slice(due.index + due.length);
  if (!/^[\s.,;:!?)]*$/.test(after)) return text;
  const trimmed = text.slice(0, due.index).replace(LEAD_IN, '').replace(/[\s,;:–—-]+$/, '').trim();
  return trimmed || text;
};

module.exports = { parseDueDate, removeDatePhrase, toPhoenixDate };
