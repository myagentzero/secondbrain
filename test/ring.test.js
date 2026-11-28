const test = require('node:test');
const assert = require('node:assert');
const { parseRingCommand } = require('../src/echo/ring');

test('ring commands parse to echo-ring arguments', () => {
  assert.deepStrictEqual(parseRingCommand('ring green'), ['green']);
  assert.deepStrictEqual(parseRingCommand('  Ring  RAINBOW '), ['rainbow']);
  assert.deepStrictEqual(parseRingCommand('ring pulse #FF8800'), ['pulse', '#ff8800']);
  assert.deepStrictEqual(parseRingCommand('ring off'), ['off']);
  assert.deepStrictEqual(parseRingCommand('ring brightness 40'), ['brightness', '40']);
  assert.deepStrictEqual(parseRingCommand('ring brightness 40%'), ['brightness', '40%']);
  assert.deepStrictEqual(parseRingCommand('ring brightness auto'), ['brightness', 'auto']);
});

test('anything else is left for capture, and shell syntax is never passed through', () => {
  assert.strictEqual(parseRingCommand('ring'), null);
  assert.strictEqual(parseRingCommand('ring the dentist tomorrow'), null);
  assert.strictEqual(parseRingCommand('call ring green'), null);
  assert.strictEqual(parseRingCommand('ring green; reboot'), null);
  assert.strictEqual(parseRingCommand('ring $(reboot)'), null);
  assert.strictEqual(parseRingCommand('ring pulse blue now'), null);
  assert.strictEqual(parseRingCommand('ring green blue'), null);
  assert.strictEqual(parseRingCommand('ring brightness high'), null);
  assert.strictEqual(parseRingCommand('ring brightness 1000'), null);
  assert.strictEqual(parseRingCommand('ring brightness'), null);
});

test('help is recognised on its own and lists the ring commands', () => {
  const { isHelpCommand, HELP_TEXT } = require('../src/slack/help');
  assert.ok(isHelpCommand('help'));
  assert.ok(isHelpCommand('  Help! '));
  assert.ok(!isHelpCommand('help me move the couch'));
  assert.ok(!isHelpCommand('ring help'));
  assert.ok(HELP_TEXT.includes('ring rainbow') && HELP_TEXT.includes('ring brightness'));
});
