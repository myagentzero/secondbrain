// "help" in the channel lists what the bot understands. Intercepted before capture.

const isHelpCommand = (text) => String(text || '').trim().toLowerCase().replace(/[.!?]+$/, '') === 'help';

const HELP_TEXT = [
  '*Capturing*',
  'Post any thought and I file it as People, Projects or Admin (with a due date if you mention one).',
  'If I am not sure, I ask in the thread: reply with one word.',
  '',
  '*Thread replies (one word)*',
  '• Destination: `People`, `Projects`, `Admin`: refile the capture',
  '• Status: `Backlog`, `Active`, `Blocked`, `Done`: update its status',
  '',
  '`help` shows this message.'
].join('\n');

module.exports = { isHelpCommand, HELP_TEXT };
