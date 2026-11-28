// Phoenix wall-clock dates without relying on a locale's date format.
//
// toLocaleDateString('en-CA') / toLocaleString('sv-SE') only give YYYY-MM-DD when Node has those
// locales; Alpine's nodejs (on the Echo) ships English-US data only, so they silently return
// "9/4/2026". formatToParts gives the numbers in any build.

const TIMEZONE = 'America/Phoenix';

const parts = (date, timeZone = TIMEZONE) => {
  const out = {};
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  for (const { type, value } of fmt.formatToParts(date)) out[type] = value;
  return out;
};

// YYYY-MM-DD in Phoenix
const phoenixDate = (date = new Date()) => {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}`;
};

// YYYY-MM-DDTHH:MM:SS in Phoenix (no offset), the format Notion date properties are written in
const phoenixDateTime = (date = new Date()) => {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
};

module.exports = { TIMEZONE, phoenixDate, phoenixDateTime };
