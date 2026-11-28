// Classify a capture with the fine-tuned local model served by llama-server (on the Echo).
//
// The model was trained to answer one word. A GBNF grammar makes "admin", "projects" or
// "people" the only possible output, and the first token's logprobs give the confidence:
// each label is a single token, so its probability renormalised over the three labels is the
// model's confidence in it. Any failure (server down, timeout, odd response) returns null so
// the caller can send the capture to Needs Review instead of guessing.

const { getLocalModelConfig } = require('../config');

const LABELS = ['admin', 'projects', 'people'];

// Must match the system prompt the model was fine-tuned with (training/secondbrain.json)
const SYSTEM_PROMPT = 'Classify the note into one category. admin: a one-off task, errand, reminder, or meeting prep. projects: ongoing multi-step work. people: about a person or a conversation to have with them. Answer with one word: admin, projects, or people.';

const GRAMMAR = `root ::= ${LABELS.map(l => `"${l}"`).join(' | ')}`;

const DEFAULT_TIMEOUT_MS = 15000;

// SmolLM2 chat template (ChatML), the same text the training script fed the model
const buildPrompt = (text) =>
  `<|im_start|>system\n${SYSTEM_PROMPT}<|im_end|>\n<|im_start|>user\n${text}<|im_end|>\n<|im_start|>assistant\n`;

// { label: probability } over the three labels, from the first token's top logprobs
const labelProbabilities = (response) => {
  const top = response?.completion_probabilities?.[0]?.top_logprobs || [];
  const raw = {};
  for (const { token, logprob } of top) {
    const label = String(token).trim();
    if (LABELS.includes(label) && !(label in raw)) raw[label] = Math.exp(logprob);
  }
  const total = Object.values(raw).reduce((a, b) => a + b, 0);
  if (!total) return null;
  return Object.fromEntries(LABELS.map(l => [l, (raw[l] || 0) / total]));
};

// Returns { destination, confidence, probabilities } or null when the model can't be reached
const classifyLocal = async (text, { fetchImpl = fetch } = {}) => {
  const cfg = getLocalModelConfig();
  if (!cfg?.baseUrl) {
    console.warn('Local model: no localModel.baseUrl in credentials.json');
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs || DEFAULT_TIMEOUT_MS);

  try {
    const response = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, '')}/completion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        prompt: buildPrompt(text),
        n_predict: 1,
        temperature: 0,
        grammar: GRAMMAR,
        n_probs: 10,
        cache_prompt: true
      })
    });
    if (!response.ok) {
      console.warn(`Local model: HTTP ${response.status}`);
      return null;
    }
    const data = await response.json();
    const probabilities = labelProbabilities(data);
    const answer = String(data.content || '').trim();
    if (!probabilities || !LABELS.includes(answer)) {
      console.warn(`Local model: unexpected response ${JSON.stringify(data).slice(0, 200)}`);
      return null;
    }
    return { destination: answer, confidence: probabilities[answer], probabilities };
  } catch (error) {
    console.warn(`Local model unreachable: ${error.name === 'AbortError' ? 'timed out' : error.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { classifyLocal, buildPrompt, labelProbabilities, LABELS, SYSTEM_PROMPT };
