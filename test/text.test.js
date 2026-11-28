const test = require('node:test');
const assert = require('node:assert');
// The spelling tests assume the full 80k dictionary. Ignore this machine's credentials.json,
// whose spelling.maxWords may be lowered (as on the Echo), so results don't depend on it.
require('../src/config').loadConfig = () => ({});

const { cleanupText, stripFiller, correctSpelling } = require('../src/text/cleanup');
const { parseDueDate, removeDatePhrase } = require('../src/text/dates');

// Friday 2026-11-27, 10am Phoenix
const NOW = new Date('2026-11-27T10:00:00-07:00');

test('filler prefixes are stripped, repeatedly, and the first letter re-capitalised', () => {
  assert.strictEqual(stripFiller('Note: remind me to submit the budget'), 'Submit the budget');
  assert.strictEqual(stripFiller('I need to finalize the agenda'), 'Finalize the agenda');
  assert.strictEqual(stripFiller("don't forget to book a desk"), 'Book a desk');
  assert.strictEqual(stripFiller('Reminder: Talk to Anish'), 'Talk to Anish');
  assert.strictEqual(stripFiller('hey, can you email Joe'), 'Email Joe');
});

test('stripping never leaves an empty capture', () => {
  assert.strictEqual(stripFiller('Remind me'), 'Remind me');
  assert.strictEqual(stripFiller('Note:'), 'Note:');
});

test('obvious typos are fixed', () => {
  assert.strictEqual(correctSpelling('review the respository'), 'review the repository');
  assert.strictEqual(correctSpelling('schedule a reivew'), 'schedule a review');
  assert.strictEqual(correctSpelling('share the knowlege base'), 'share the knowledge base');
  assert.strictEqual(correctSpelling('remmediate the tickets'), 'remediate the tickets');
});

test('real words outside the 40k most common are kept, not "corrected"', () => {
  assert.strictEqual(correctSpelling('the curated offer'), 'the curated offer');
  assert.strictEqual(correctSpelling('sleep deprivation'), 'sleep deprivation');
  assert.strictEqual(correctSpelling('the outrage was loud'), 'the outrage was loud');
});

test('tech terms win over dictionary look-alikes, capitalised or not', () => {
  assert.strictEqual(correctSpelling('the deprication plan'), 'the deprecation plan');
  assert.strictEqual(correctSpelling('Deprication of the v1 API'), 'Deprecation of the v1 API');
  assert.strictEqual(correctSpelling('Depricated endpoints'), 'Deprecated endpoints');
  assert.strictEqual(cleanupText('Note: deprication notice for the old repos'), 'Deprecation notice for the old repos');
  // A capitalised word near no curated term is a name, and stays
  assert.strictEqual(correctSpelling('Anish and Mayur'), 'Anish and Mayur');
});

test('names, acronyms, jargon, IDs and URLs are never "corrected"', () => {
  const keep = 'Talk to Anish about the Redis outage on EP-93098, INC6517488 and https://jira.example.com/x';
  assert.strictEqual(correctSpelling(keep), keep);
  assert.strictEqual(correctSpelling('merge the repos and update nuget'), 'merge the repos and update nuget');
});

test('Slack link markup is reduced to its label', () => {
  assert.strictEqual(cleanupText('Read <https://example.com/doc|the AAR doc>'), 'Read the AAR doc');
});

test('due dates: explicit, weekday, relative, and M-D after a date word', () => {
  assert.strictEqual(parseDueDate('Submit AWS budget before 09/04/2026', NOW).date, '2026-09-04');
  assert.strictEqual(parseDueDate('finalize agenda with Dan on Monday', NOW).date, '2026-11-30');
  assert.strictEqual(parseDueDate('call mom tomorrow at 3pm', NOW).date, '2026-11-28');
  assert.strictEqual(parseDueDate('follow up next week', NOW).date, '2026-12-04');
  assert.strictEqual(parseDueDate('Submit report by 12-5', NOW).date, '2026-12-05');
  assert.strictEqual(parseDueDate('Get report from Stacy. Morning of 11-20.', NOW).date, '2027-11-20');
});

test('no due date from times alone, ticket IDs, versions or ranges', () => {
  for (const text of ['Watch recording at 3pm', 'INC6517488 email', 'version 2.3 rollout', 'Follow up on EP-93098 in 2-3 days', 'Q2 budget review']) {
    assert.strictEqual(parseDueDate(text, NOW), null, text);
  }
});

test('a trailing date phrase leaves the title; one mid-sentence stays', () => {
  const strip = (t) => removeDatePhrase(t, parseDueDate(t, NOW));
  assert.strictEqual(strip('Submit AWS budget in PCP before 09/04/2026'), 'Submit AWS budget in PCP');
  assert.strictEqual(strip('Submit report by 12-5.'), 'Submit report');
  assert.strictEqual(strip('Book a desk for Tuesday, then email Joe'), 'Book a desk for Tuesday, then email Joe');
  assert.strictEqual(strip('I need to book a desk for Tuesday'), 'I need to book a desk');
  assert.strictEqual(strip('Tomorrow'), 'Tomorrow');
});

const { correctCapture, capitalize } = require('../src/text/cleanup');

test('captures: typos fixed and capitalisation tidied, wording kept', () => {
  assert.strictEqual(correctCapture('setup meeting invite to sync with Dwayne'), 'Setup meeting invite to sync with Dwayne');
  assert.strictEqual(correctCapture('follow up on the trustee issue on monday'), 'Follow up on the trustee issue on Monday');
  assert.strictEqual(correctCapture('Talk to Ketaki in mondays standup. then reivew the respository'),
    "Talk to Ketaki in Monday's standup. Then review the repository");
  // Filler is not stripped from a capture: the Inbox Log keeps the note as written
  assert.strictEqual(correctCapture('remind me to book a desk'), 'Remind me to book a desk');
});

test('captures: Slack entities decoded, "i" capitalised, list items and lines start upper-case', () => {
  assert.strictEqual(correctCapture('Bryan &amp; Dhanashri: plan by end of september'), 'Bryan & Dhanashri: plan by end of September');
  assert.strictEqual(correctCapture("i think i'll ask Joe. i'm not sure"), "I think I'll ask Joe. I'm not sure");
  assert.strictEqual(correctCapture('Discuss\nrelease challenge\n• check ADS\n1. recognition for Dollar Door'),
    'Discuss\nRelease challenge\n• Check ADS\n1. Recognition for Dollar Door');
});

test('capitalisation leaves URLs, paths, emails, code, mixed case and ambiguous months alone', () => {
  const keep = [
    'Review https://github.com/gdcorp-ecomm/hermes/pull/671 and catalog-query',
    'Update ATLSOAP.wscBonsai with the nuget url. eComm weekly staff 10-29.',
    'Check /srv/models/x.gguf and src/text',
    'Watch it. `processAsync` calls batchProcess',
    'Compile updates (e.g. nes progress) for the MBR',
    'We may need to march on'
  ];
  for (const text of keep) assert.strictEqual(capitalize(text), text);
  assert.strictEqual(capitalize('email joe@example.com about it. done.'), 'Email joe@example.com about it. Done.');
  assert.strictEqual(capitalize('on mondays we meet'), 'On mondays we meet');
});
