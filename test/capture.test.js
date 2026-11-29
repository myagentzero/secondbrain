const test = require('node:test');
const assert = require('node:assert');
const { categorizeMessage, reclassifyMessage, extractPersonName, toName } = require('../src/capture/categorize');
const { buildPrompt, labelProbabilities, SYSTEM_PROMPT } = require('../src/llm/local');

const NOW = new Date('2026-11-27T10:00:00-07:00');
const answer = (destination, confidence = 0.9) => async () => ({ destination, confidence, probabilities: {} });

test('admin capture: cleaned title, due date pulled out, original detail kept', async () => {
  const r = await categorizeMessage('Note: remind me to submit AWS budget in PCP before 09/04/2026', { now: NOW, classify: answer('admin') });
  assert.strictEqual(r.destination, 'admin');
  assert.strictEqual(r.name, 'Submit AWS budget in PCP');
  assert.strictEqual(r.dueDate, '2026-09-04');
  assert.strictEqual(r.status, 'Backlog');
  assert.strictEqual(r.notes, 'Submit AWS budget in PCP before 09/04/2026');
});

test('people capture is filed under the person, with the note as the follow-up', async () => {
  const r = await categorizeMessage('Talk to Anish about moving basket to its own Katana account', { now: NOW, classify: answer('people') });
  assert.strictEqual(r.name, 'Anish');
  assert.strictEqual(r.followUps, 'Talk to Anish about moving basket to its own Katana account');
});

test('projects capture keeps the cleaned text as its next action', async () => {
  const r = await categorizeMessage('Write up the approach for the catalog migration and set up a reivew', { now: NOW, classify: answer('projects') });
  assert.strictEqual(r.nextAction, 'Write up the approach for the catalog migration and set up a review');
});

test('a project keeps a date pulled from the message as its due date', async () => {
  const r = await categorizeMessage('Launch the new checkout flow by 12/15/2026', { now: NOW, classify: answer('projects') });
  assert.strictEqual(r.dueDate, '2026-12-15');
});

test('an unreachable model sends the capture to Needs Review', async () => {
  const r = await categorizeMessage('Something to do', { now: NOW, classify: async () => null });
  assert.strictEqual(r.destination, 'needs_review');
  assert.strictEqual(r.confidence, 0);
});

test('reclassify builds fields for the chosen category with no model call', async () => {
  const r = await reclassifyMessage('Talk to Ketaki about the AAR', 'people', 'Backlog', { now: NOW });
  assert.strictEqual(r.destination, 'people');
  assert.strictEqual(r.name, 'Ketaki');
});

test('person names: verbs at sentence start, full names, subjects; not teams or weekdays', () => {
  assert.strictEqual(extractPersonName('Confirm Dan Mitra is onboarded to the review'), 'Dan Mitra');
  assert.strictEqual(extractPersonName('Joe will lead the free trial'), 'Joe');
  assert.strictEqual(extractPersonName('Set up 1:1 with Ketaki about moving'), 'Ketaki');
  assert.strictEqual(extractPersonName('Check with the team about it'), null);
  assert.strictEqual(extractPersonName('Sync with Security on Monday'), null);
});

test('names are cut at the first sentence and word boundary', () => {
  assert.strictEqual(toName('Book a desk. Then email Joe.'), 'Book a desk');
  const long = toName('a'.repeat(30) + ' ' + 'b'.repeat(30) + ' ' + 'c'.repeat(60));
  assert.ok(long.length <= 101 && long.endsWith('…'));
});

test('the prompt uses the exact ChatML template and system prompt the model was trained on', () => {
  assert.strictEqual(buildPrompt('x'), `<|im_start|>system\n${SYSTEM_PROMPT}<|im_end|>\n<|im_start|>user\nx<|im_end|>\n<|im_start|>assistant\n`);
});

test('confidence is renormalised over the three labels from llama-server logprobs', () => {
  const p = labelProbabilities({
    completion_probabilities: [{ top_logprobs: [
      { token: 'admin', logprob: Math.log(0.6) },
      { token: 'projects', logprob: Math.log(0.2) },
      { token: ' admin', logprob: Math.log(0.1) }
    ] }]
  });
  assert.ok(Math.abs(p.admin - 0.75) < 1e-9 && Math.abs(p.projects - 0.25) < 1e-9 && p.people === 0);
  assert.strictEqual(labelProbabilities({}), null);
});
