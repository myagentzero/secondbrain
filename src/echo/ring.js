const { execFile } = require('child_process');

// Slack control for the Echo Dot's light ring. "ring green", "ring rainbow", "ring pulse blue",
// "ring brightness 40", "ring off". The work happens in scripts/echo-ring/echo-ring, installed on
// the Echo as /usr/local/bin/echo-ring; this module validates the words and runs it locally.

const WORD = /^#?[a-z0-9]{1,12}%?$/i;
const TIMEOUT_MS = 10000;

// "ring ..." -> ['green'], or null when the message isn't a ring command. Anything with a
// character outside [#a-z0-9%] is rejected rather than escaped, so Slack text never reaches a shell.
const parseRingCommand = (text) => {
  const words = String(text || '').trim().split(/\s+/);
  if (words[0]?.toLowerCase() !== 'ring' || words.length < 2 || words.length > 3) return null;
  const args = words.slice(1);
  if (!args.every(w => WORD.test(w))) return null;
  if (args.length === 1 && args[0].toLowerCase() === 'brightness') return null;
  if (args.length === 2) {
    const verb = args[0].toLowerCase();
    if (verb === 'brightness' ? !/^(\d{1,3}%?|auto)$/i.test(args[1]) : verb !== 'pulse') return null;
  }
  return args.map(w => w.toLowerCase());
};

// No shell is involved: execFile passes the arguments straight to echo-ring
const runRing = (args) =>
  new Promise((resolve, reject) => {
    execFile('echo-ring', args, { timeout: TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error) return reject(new Error((stderr || stdout || error.message).trim()));
      resolve(stdout.trim());
    });
  });

module.exports = { parseRingCommand, runRing };
