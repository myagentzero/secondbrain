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
  '*Echo light ring*',
  '• `ring <colour>`: solid colour. Names: red, orange, yellow, green, lime, teal, cyan, blue, purple, violet, magenta, pink, white, warm. Or a hex like `ring #ff8800`',
  '• `ring rainbow`: rotating rainbow',
  '• `ring pulse <colour>`: breathing colour, e.g. `ring pulse blue`',
  '• `ring brightness <0-100>`: fixed brightness, e.g. `ring brightness 40`',
  '• `ring brightness auto`: follow the ambient light sensor',
  '• `ring off`: stop the effect',
  '',
  '*Echo alarm clock*',
  '• `alarm <time>`: wake-up alarm at the next time it reads on the clock (the Echo clock), e.g. `alarm 6:30`, `alarm 6:30pm` or `alarm 18:30`',
  '• `alarms`: list pending alarms',
  '• `alarm cancel`: cancel all pending alarms',
  '• `alarm stop`: silence an alarm that is ringing (or short-press the Echo Action button)',
  '• `alarm snooze`: snooze for 9 minutes (or hold the Echo Action button for 1s)',
  '',
  '`help` shows this message.'
].join('\n');

module.exports = { isHelpCommand, HELP_TEXT };
