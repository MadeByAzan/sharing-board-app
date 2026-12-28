// Sharing Board. Copyright (c) 2026 madebyazan, https://madebyazan.com/?from=github. MIT licence: keep this notice.

export const NOTE_BYTE_CAP = 100 * 1024;

const DEFAULTS = {
  boardName: 'Sharing Board',
  expireAfterHours: 24,
  anyoneCanDelete: false,
  maxFileMB: 100,
  maxTotalGB: 2,
  maxItems: 200,
  maxNoteCharacters: 2000,
  checkAdultContent: true,
  checkForNewItemsEverySeconds: 10,
  showCredit: true,
  colours: { background: '#ffffff', text: '#1b1b1f', accent: '#2f6fed', note: '#ffd93d' },
};

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const positive = (v) => isNumber(v) && v > 0;
const whole = (max) => (v) => Number.isInteger(v) && v >= 1 && v <= max;
const yesNo = (v) => typeof v === 'boolean';
const hexColour = (v) => typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v);

const RULES = {
  boardName: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 60,
  expireAfterHours: (v) => v === null || (positive(v) && v <= 876000),
  anyoneCanDelete: yesNo,
  maxFileMB: positive,
  maxTotalGB: positive,
  maxItems: whole(100000),
  maxNoteCharacters: whole(NOTE_BYTE_CAP),
  checkAdultContent: yesNo,
  checkForNewItemsEverySeconds: (v) => isNumber(v) && v >= 1 && v <= 3600,
  showCredit: yesNo,
};

export function safeSettings(given) {
  const source = given && typeof given === 'object' ? given : {};
  const safe = {};
  for (const [key, ok] of Object.entries(RULES)) {
    safe[key] = ok(source[key]) ? source[key] : DEFAULTS[key];
  }
  const colours = source.colours && typeof source.colours === 'object' ? source.colours : {};
  safe.colours = {};
  for (const [key, fallback] of Object.entries(DEFAULTS.colours)) {
    safe.colours[key] = hexColour(colours[key]) ? colours[key].toLowerCase() : fallback;
  }
  return safe;
}

export function expiryWords(hours) {
  const plural = (n, word) => `${n.toLocaleString('en-GB')} ${word}${n === 1 ? '' : 's'}`;
  if (hours < 1) return plural(Math.max(1, Math.round(hours * 60)), 'minute');
  if (hours >= 48 && hours % 24 === 0) return plural(hours / 24, 'day');
  return plural(hours, 'hour');
}
