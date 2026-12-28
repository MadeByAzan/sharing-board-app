// Sharing Board. Copyright (c) 2026 madebyazan, https://madebyazan.com/?from=github. MIT licence: keep this notice.

import { DurableObject } from 'cloudflare:workers';
import settings from '../public/settings.js';
import { NOTE_BYTE_CAP, safeSettings } from '../public/settings-safe.js';

const SETTINGS = safeSettings(settings);

const MEGABYTE = 1024 * 1024;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const MAX_UPLOAD_BYTES = Math.round(SETTINGS.maxFileMB * MEGABYTE);
const MAX_TOTAL_BYTES = Math.round(SETTINGS.maxTotalGB * 1024 * MEGABYTE);
const MAX_ITEMS = SETTINGS.maxItems;
const MAX_NOTE_CHARS = SETTINGS.maxNoteCharacters;
// JSON can write one character as six (\u0000), and the rest of the request needs a little room
const MAX_JSON_CHARS = NOTE_BYTE_CAP * 6 + 1024;
const MAX_PREVIEW_BYTES = 600 * 1024;
const PREVIEW_TYPES = new Set(['image/webp', 'image/png', 'image/jpeg']);

const ITEM_LIFETIME_MS =
  SETTINGS.expireAfterHours === null ? null : Math.round(SETTINGS.expireAfterHours * HOUR_MS);
// "Never" is a date far away, so the queries work the same either way
const NEVER = Date.UTC(9999, 0, 1);
const expiryFrom = (createdAt) =>
  ITEM_LIFETIME_MS === null ? NEVER : createdAt + ITEM_LIFETIME_MS;

const WRITES_PER_MINUTE = 120;
const READS_PER_MINUTE = 600;

const PURGE_EVERY_MS = 15 * MINUTE_MS;
const PURGE_BATCH = 100;

const EXAMPLE_PATH = '/example';
const EXAMPLE_MESSAGE = 'This is the example board. Nothing here can be changed.';

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unitIndex]}`;
}

const toUtf8 = (text) => new TextEncoder().encode(text);
const toHex = (buffer) =>
  [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));

// An error whose message is meant for the visitor
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store');
  headers.set('x-robots-tag', 'noindex');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-made-by', 'madebyazan (https://madebyazan.com/?from=github)');
  return new Response(JSON.stringify(data), { ...init, headers });
}

function errorResponse(status, message) {
  return json({ error: message }, { status });
}

async function weakEtag(body) {
  return `W/"${toHex(await crypto.subtle.digest('SHA-1', toUtf8(body)))}"`;
}

// Sends the name twice: plain letters for old browsers, the real one for the rest
function contentDisposition(type, filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// One of these runs per visitor. Ordinary requests are counted in memory. Password tries are
// saved, so restarting the Worker doesn't give anyone ten more
export class RateLimiter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.windows = new Map();
  }

  hit(kind, limit, periodMs) {
    const now = Date.now();
    let current = this.windows.get(kind);
    if (!current || now - current.start >= periodMs) {
      current = { start: now, count: 0 };
      this.windows.set(kind, current);
    }
    current.count += 1;
    return current.count <= limit;
  }

  async tryLogin(limit, periodMs) {
    const now = Date.now();
    const saved = await this.ctx.storage.get('login');
    const current = saved && now - saved.start < periodMs ? saved : { start: now, count: 0 };
    if (current.count >= limit) return false;
    await this.ctx.storage.put('login', { start: current.start, count: current.count + 1 });
    await this.ctx.storage.setAlarm(current.start + periodMs);
    return true;
  }

  async clearLogin() {
    await this.ctx.storage.delete('login');
    await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

// One home connection has a huge number of IPv6 addresses that share their first four groups,
// so those count as one visitor
function visitorKey(ip) {
  if (!ip || !ip.includes(':')) return ip || 'unknown';
  const groupsOf = (part) => (part ? part.split(':') : []);
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const start = groupsOf(head);
  const end = groupsOf(tail);
  const missing = Array(Math.max(0, 8 - start.length - end.length)).fill('0');
  const network = [...start, ...missing, ...end].slice(0, 4);
  return `${network.map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// The board makes its own table the first time it is used, so there is nothing to set up
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('text', 'file')),
    name        TEXT,
    mime        TEXT,
    size        INTEGER NOT NULL,
    content     TEXT,
    r2_key      TEXT,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    x           REAL,
    y           REAL,
    owner       TEXT,
    has_preview INTEGER NOT NULL DEFAULT 0,
    edited_at   INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS idx_items_expires ON items(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at DESC)',
];

let schemaReady = null;

function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql))).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

const COLUMNS =
  'id, kind, name, mime, size, content, r2_key, created_at, expires_at, x, y, owner, has_preview, edited_at';

const fileKey = (id) => `items/${id}`;
const previewKey = (id) => `previews/${id}`;

function toItem(row, viewer) {
  const item = {
    id: row.id,
    kind: row.kind,
    name: row.name,
    mime: row.mime,
    size: row.size,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    x: row.x ?? 10,
    y: row.y ?? 10,
    mine: canChange(row, viewer),
    preview: !!row.has_preview,
  };
  if (row.kind === 'text' && row.content !== null) item.content = row.content;
  if (row.edited_at) item.editedAt = row.edited_at;
  return item;
}

function canChange(row, viewer) {
  return !!viewer && row.owner === viewer;
}

// Positions are percentages of the board. Anything without one lands near the middle, a little
// apart so that two items don't sit exactly on top of each other
function normalisePosition(pos) {
  const tidy = (given) => {
    const isGiven = given !== null && given !== undefined && given !== '';
    const value =
      isGiven && Number.isFinite(Number(given)) ? Number(given) : 41.6 + Math.random() * 6;
    return Math.min(99, Math.max(0, Math.round(value * 1000) / 1000));
  };
  return { x: tidy(pos?.x), y: tidy(pos?.y) };
}

async function getRow(env, id) {
  return env.DB.prepare(`SELECT ${COLUMNS} FROM items WHERE id = ?1`).bind(id).first();
}

async function getLiveRow(env, id, now, message = 'Item not found.') {
  const row = await getRow(env, id);
  if (!row || row.expires_at <= now) throw new HttpError(404, message);
  return row;
}

const changedNothing = (result) => !result.meta || result.meta.changes === 0;

function boardFull(detail = '') {
  const advice =
    ITEM_LIFETIME_MS === null
      ? 'Delete something to make room.'
      : 'Delete something or wait for items to expire.';
  return new HttpError(507, `Board is full${detail ? ` (${detail})` : ''}. ${advice}`);
}

const spaceUsed = (bytes) => `${formatBytes(bytes)} of ${formatBytes(MAX_TOTAL_BYTES)} used`;

// The limits are checked again inside the insert itself. Several uploads can finish at the same
// moment, and each of them would have seen a free place beforehand
async function insertRow(env, row) {
  const result = await env.DB.prepare(
    `INSERT INTO items (${COLUMNS})
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, NULL
     FROM (SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS total FROM items WHERE expires_at > ?8) AS used
     WHERE used.n < ?13 AND used.total + ?5 <= ?14`,
  )
    .bind(
      row.id,
      row.kind,
      row.name,
      row.mime,
      row.size,
      row.content,
      row.r2_key,
      row.created_at,
      row.expires_at,
      row.x,
      row.y,
      row.owner,
      MAX_ITEMS,
      MAX_TOTAL_BYTES,
    )
    .run();
  if (changedNothing(result)) throw boardFull();
}

async function usage(env, now) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS total FROM items WHERE expires_at > ?1',
  )
    .bind(now)
    .first();
  return { count: row ? Number(row.n) : 0, bytes: row ? Number(row.total) : 0 };
}

async function assertCapacity(env, now, incomingBytes) {
  const used = await usage(env, now);
  if (used.count >= MAX_ITEMS) {
    throw boardFull(`${MAX_ITEMS} ${MAX_ITEMS === 1 ? 'item' : 'items'}`);
  }
  if (used.bytes + incomingBytes > MAX_TOTAL_BYTES) throw boardFull(spaceUsed(used.bytes));
}

async function listItems(env, now, viewer) {
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} FROM items WHERE expires_at > ?1 ORDER BY created_at ASC LIMIT ?2`,
  )
    .bind(now, MAX_ITEMS)
    .all();
  return results.map((row) => toItem(row, viewer));
}

function checkedTextSize(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new HttpError(400, 'Text is empty.');
  }
  const size = toUtf8(text).byteLength;
  if (size > NOTE_BYTE_CAP) {
    throw new HttpError(
      413,
      `Text is too large (${formatBytes(size)}). Limit is ${formatBytes(NOTE_BYTE_CAP)}. Save it as a file instead.`,
    );
  }
  if (text.length > MAX_NOTE_CHARS) {
    const length = text.length.toLocaleString('en-GB');
    const limit = MAX_NOTE_CHARS.toLocaleString('en-GB');
    throw new HttpError(
      413,
      `Note is too long (${length} characters). Limit is ${limit}. Save it as a file instead.`,
    );
  }
  return size;
}

async function createText(env, text, pos, owner, now) {
  const size = checkedTextSize(text);
  await assertCapacity(env, now, size);
  const row = {
    id: crypto.randomUUID(),
    kind: 'text',
    name: null,
    mime: 'text/plain',
    size,
    content: text,
    r2_key: null,
    created_at: now,
    expires_at: expiryFrom(now),
    ...normalisePosition(pos),
    owner,
  };
  await insertRow(env, row);
  return toItem(row, owner);
}

async function createFile(env, body, { name, mime, size, lines }, pos, owner, now) {
  if (!body) throw new HttpError(400, 'No file data received.');
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'File is empty.');
  if (size > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, `File is too big. The limit is ${formatBytes(MAX_UPLOAD_BYTES)}.`);
  }
  await assertCapacity(env, now, size);

  const id = crypto.randomUUID();
  const key = fileKey(id);
  let object;
  try {
    object = await env.FILES.put(key, body, {
      httpMetadata: { contentType: mime },
      customMetadata: lines ? { name, lines } : { name },
    });
  } catch (err) {
    console.error('R2 put failed', err);
    throw new HttpError(400, 'Upload was interrupted. Please try again.');
  }
  if (!object) throw new HttpError(500, 'Storage write failed.');

  try {
    if (object.size !== size) {
      throw new HttpError(400, 'Upload was cut short. Please try again.');
    }
    const row = {
      id,
      kind: 'file',
      name,
      mime,
      size,
      content: null,
      r2_key: key,
      created_at: now,
      expires_at: expiryFrom(now),
      ...normalisePosition(pos),
      owner,
    };
    await insertRow(env, row);
    return toItem(row, owner);
  } catch (err) {
    // Without a row nothing would ever delete the file
    await env.FILES.delete(key);
    throw err;
  }
}

async function updatePosition(env, id, pos, now, viewer) {
  if (!Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) {
    throw new HttpError(400, 'Send JSON: { "x": 0-100, "y": 0-100 }');
  }
  const row = await getLiveRow(env, id, now);
  if (!canChange(row, viewer)) {
    throw new HttpError(403, 'Only the device that added this can move it.');
  }
  const { x, y } = normalisePosition(pos);
  const result = await env.DB.prepare(
    'UPDATE items SET x = ?1, y = ?2 WHERE id = ?3 AND expires_at > ?4',
  )
    .bind(x, y, id, now)
    .run();
  if (changedNothing(result)) throw new HttpError(404, 'Item not found.');
  return { x, y };
}

async function updateText(env, id, text, now, viewer) {
  const size = checkedTextSize(text);
  const row = await getLiveRow(env, id, now);
  if (row.kind !== 'text') throw new HttpError(400, 'Only notes can be edited.');
  if (!canChange(row, viewer)) {
    throw new HttpError(403, 'Only the device that added this can edit it.');
  }
  if (size > row.size) {
    const used = await usage(env, now);
    if (used.bytes + size - row.size > MAX_TOTAL_BYTES) throw boardFull(spaceUsed(used.bytes));
  }
  const result = await env.DB.prepare(
    "UPDATE items SET content = ?1, size = ?2, edited_at = ?3 WHERE id = ?4 AND kind = 'text' AND expires_at > ?3",
  )
    .bind(text, size, now, id)
    .run();
  if (changedNothing(result)) throw new HttpError(404, 'Item not found.');
  return { content: text, size, editedAt: now };
}

const LINE_COUNT_PATTERN = /^\d{1,10}$/;
const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
// Types a browser can show without being able to run anything. The rest are sent as downloads
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/heic',
  'image/heif',
  'image/tiff',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/flac',
  'application/pdf',
  'text/plain',
]);
const isInlineSafe = (mime) => INLINE_TYPES.has(mime);

function cleanMime(raw) {
  const mime = String(raw || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return MIME_PATTERN.test(mime) ? mime : 'application/octet-stream';
}

// Uploaded files share the board's address, so they must never get to run as part of it
function setFilePolicy(headers, mime) {
  const isMedia = /^(image|video|audio)\//.test(mime);
  const sentType = isInlineSafe(mime) || isMedia ? mime : 'application/octet-stream';
  headers.set('content-type', sentType);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('cross-origin-resource-policy', 'same-origin');
  headers.set('x-robots-tag', 'noindex');
  if (mime === 'image/svg+xml') {
    headers.set(
      'content-security-policy',
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
  } else if (!isInlineSafe(mime) || /^(text|image)\//.test(mime)) {
    headers.set('content-security-policy', "default-src 'none'; sandbox");
  } else {
    // A PDF, video or sound opened on its own shows nothing under that policy
    headers.delete('content-security-policy');
  }
}

function setDisposition(headers, mime, name, forceDownload) {
  const type = !forceDownload && isInlineSafe(mime) ? 'inline' : 'attachment';
  headers.set('content-disposition', contentDisposition(type, name || 'file'));
}

// Reads "bytes=0-499" or "bytes=500-". Returns null when the whole file is wanted
function parseRange(header, size) {
  const match = /^bytes=(\d+)-(\d*)$/.exec((header || '').trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return { start, end, isValid: start < size && end >= start };
}

const rangeNotSatisfiable = (size) =>
  new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });

async function getFile(env, id, now, forceDownload, rangeHeader) {
  const notFound = 'File not found or expired.';
  const row = await getLiveRow(env, id, now, notFound);
  if (row.kind !== 'file' || !row.r2_key) throw new HttpError(404, notFound);
  const range = parseRange(rangeHeader, row.size);
  if (range && !range.isValid) return rangeNotSatisfiable(row.size);

  const length = range ? range.end - range.start + 1 : row.size;
  const options = range ? { range: { offset: range.start, length } } : undefined;
  const object = await env.FILES.get(row.r2_key, options);
  if (!object) throw new HttpError(404, notFound);

  const mime = cleanMime(row.mime);
  const headers = new Headers({
    'accept-ranges': 'bytes',
    'content-length': String(length),
    etag: object.httpEtag,
    'cache-control': 'private, max-age=3600',
  });
  setFilePolicy(headers, mime);
  setDisposition(headers, mime, row.name, forceDownload);
  if (range) headers.set('content-range', `bytes ${range.start}-${range.end}/${object.size}`);
  const lines = object.customMetadata?.lines;
  if (lines && LINE_COUNT_PATTERN.test(lines)) headers.set('x-line-count', lines);
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

// Copyright (c) 2026 madebyazan. MIT licence.

async function deleteItem(env, id, viewer) {
  const row = await getRow(env, id);
  if (!row) throw new HttpError(404, 'Item not found.');
  if (!SETTINGS.anyoneCanDelete && !canChange(row, viewer)) {
    throw new HttpError(403, 'Only the device that added this can delete it.');
  }
  await env.DB.prepare('DELETE FROM items WHERE id = ?1').bind(id).run();
  if (row.r2_key) await env.FILES.delete([row.r2_key, previewKey(id)]);
}

// Deletes expired items in batches, files first. If it stops halfway, the rows that are left
// still say which files to delete next time
async function purgeExpired(env, now) {
  let rowCount = 0;
  let fileCount = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      'SELECT id, r2_key, has_preview FROM items WHERE expires_at <= ?1 LIMIT ?2',
    )
      .bind(now, PURGE_BATCH)
      .all();
    if (results.length === 0) break;

    const keys = results
      .flatMap((row) => [row.r2_key, row.has_preview ? previewKey(row.id) : null])
      .filter(Boolean);
    if (keys.length > 0) await env.FILES.delete(keys);

    const placeholders = results.map((_, index) => `?${index + 1}`).join(', ');
    await env.DB.prepare(`DELETE FROM items WHERE id IN (${placeholders})`)
      .bind(...results.map((row) => row.id))
      .run();
    rowCount += results.length;
    fileCount += keys.length;
    if (results.length < PURGE_BATCH) break;
  }
  return { rowCount, fileCount };
}

// Each Worker remembers only its own last clean-up, which is often enough
let lastPurgeAt = 0;

function purgeIfDue(env, ctx) {
  const now = Date.now();
  if (now - lastPurgeAt < PURGE_EVERY_MS) return;
  lastPurgeAt = now;
  ctx.waitUntil(
    purgeExpired(env, now).catch((err) => console.error('background purge failed', err)),
  );
}

async function setPreview(env, id, body, size, mime, viewer, now) {
  const row = await getLiveRow(env, id, now);
  if (row.kind !== 'file') throw new HttpError(404, 'Item not found.');
  if (!canChange(row, viewer)) {
    throw new HttpError(403, 'Only the device that added this can set its preview.');
  }
  if (row.has_preview) throw new HttpError(409, 'Preview already set.');
  if (!PREVIEW_TYPES.has(mime)) throw new HttpError(415, 'Preview must be WebP, PNG or JPEG.');
  if (!Number.isInteger(size) || size <= 0 || size > MAX_PREVIEW_BYTES) {
    throw new HttpError(413, 'Preview is too large.');
  }
  if (!body) throw new HttpError(400, 'No preview data received.');
  try {
    await env.FILES.put(previewKey(id), body, { httpMetadata: { contentType: mime } });
  } catch (err) {
    console.error('R2 preview put failed', err);
    throw new HttpError(400, 'Preview upload was interrupted.');
  }
  const result = await env.DB.prepare('UPDATE items SET has_preview = 1 WHERE id = ?1')
    .bind(id)
    .run();
  if (changedNothing(result)) {
    // The item was deleted while its preview was on the way
    await env.FILES.delete(previewKey(id));
    throw new HttpError(404, 'Item not found.');
  }
}

async function getPreview(env, id, now) {
  const row = await getLiveRow(env, id, now, 'No preview.');
  const object = row.has_preview ? await env.FILES.get(previewKey(id)) : null;
  if (!object) throw new HttpError(404, 'No preview.');
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType || 'image/webp',
      'content-length': String(object.size),
      etag: object.httpEtag,
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
      'x-robots-tag': 'noindex',
    },
  });
}

const READ_METHODS = new Set(['GET', 'HEAD']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function limiterFor(env, request) {
  const visitor = visitorKey(request.headers.get('cf-connecting-ip'));
  return env.LIMITER.get(env.LIMITER.idFromName(visitor));
}

// If the limiter itself is down, requests are let through: a board that works matters more
async function isRateLimited(request, env) {
  if (!env.LIMITER) return false;
  const isWrite = WRITE_METHODS.has(request.method);
  const limit = isWrite ? WRITES_PER_MINUTE : READS_PER_MINUTE;
  try {
    return !(await limiterFor(env, request).hit(isWrite ? 'write' : 'read', limit, MINUTE_MS));
  } catch (err) {
    console.error('rate limiter unavailable', err);
    return false;
  }
}

const ITEM_PATH = /^\/api\/items\/([0-9a-f-]{36})(\/blob|\/preview)?$/;
const SHORT_FILE_PATH = /^\/f\/([0-9a-f-]{36})$/;

const OWNER_HEADER = 'x-owner';
const OWNER_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

function ownerOf(request) {
  const raw = request.headers.get(OWNER_HEADER);
  return raw && OWNER_PATTERN.test(raw) ? raw : null;
}

const LOGIN_PATH = '/api/login';
const LOGIN_TRIES = 10;
const LOGIN_WINDOW_MS = HOUR_MS;
const SESSION_COOKIE = 'board_session';
const SESSION_LONG_MS = 90 * DAY_MS;
const SESSION_SHORT_MS = 12 * HOUR_MS;
const SESSION_PATTERN = /^(\d{13})\.([0-9a-f]{64})$/;

const hasPassword = (env) => env.BOARD_PASSWORD !== undefined;
const passwordOf = (env) => String(env.BOARD_PASSWORD ?? '').trim();

// The password itself signs the cookie, so changing it signs everyone out
const sessionKey = (env) =>
  crypto.subtle.importKey(
    'raw',
    toUtf8(passwordOf(env)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );

const sessionMessage = (expiresAt) => toUtf8(`${SESSION_COOKIE}:${expiresAt}`);

async function newSession(env, expiresAt) {
  const signature = await crypto.subtle.sign(
    'HMAC',
    await sessionKey(env),
    sessionMessage(expiresAt),
  );
  return `${expiresAt}.${toHex(signature)}`;
}

async function isUnlocked(request, env) {
  if (!hasPassword(env)) return true;
  // An empty password keeps the board shut, because someone meant to lock it
  if (!passwordOf(env)) return false;
  const cookies = (request.headers.get('cookie') || '').split(';').map((cookie) => cookie.trim());
  const saved = cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));
  const match = saved && SESSION_PATTERN.exec(saved.slice(SESSION_COOKIE.length + 1));
  if (!match) return false;
  const [, expiresAt, signature] = match;
  if (Number(expiresAt) <= Date.now()) return false;
  return crypto.subtle.verify(
    'HMAC',
    await sessionKey(env),
    fromHex(signature),
    sessionMessage(expiresAt),
  );
}

// Compared as hashes of equal length and in constant time, so the answer's timing gives nothing away
async function isRightPassword(given, env) {
  if (!passwordOf(env)) return false;
  const [givenHash, realHash] = await Promise.all(
    [given, passwordOf(env)].map((text) => crypto.subtle.digest('SHA-256', toUtf8(text))),
  );
  return crypto.subtle.timingSafeEqual(givenHash, realHash);
}

async function handleLogin(request, env, url) {
  if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
  if (!hasPassword(env)) return json({ ok: true });
  const { password, keep } = await readJson(request, 4096);
  let limiter;
  let mayTry;
  try {
    limiter = limiterFor(env, request);
    mayTry = await limiter.tryLogin(LOGIN_TRIES, LOGIN_WINDOW_MS);
  } catch (err) {
    // Unlike the ordinary limit this one stays shut, or anyone could keep guessing
    console.error('login limiter unavailable', err);
    throw new HttpError(503, 'Couldn’t check the password. Try again in a minute.');
  }
  if (!mayTry) throw new HttpError(429, 'Too many wrong passwords. Try again in an hour.');
  const given = typeof password === 'string' ? password.trim() : '';
  if (!(await isRightPassword(given, env))) {
    throw new HttpError(403, 'That’s not the password. Try again.');
  }
  await limiter.clearLogin();

  const staySignedIn = keep === true;
  const expiresAt = Date.now() + (staySignedIn ? SESSION_LONG_MS : SESSION_SHORT_MS);
  const cookie = [
    `${SESSION_COOKIE}=${await newSession(env, expiresAt)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (url.protocol === 'https:') cookie.push('Secure');
  if (staySignedIn) cookie.push(`Max-Age=${SESSION_LONG_MS / 1000}`);
  return json({ ok: true }, { headers: { 'set-cookie': cookie.join('; ') } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === EXAMPLE_PATH || path.startsWith(`${EXAMPLE_PATH}/`)) {
      const rest = path.slice(EXAMPLE_PATH.length) || '/';
      // new URL('//host', url) would leave this site
      if (rest.startsWith('//')) return new Response('Not found', { status: 404 });
      return exampleBoard(request, env, url, rest);
    }
    const shortFile = SHORT_FILE_PATH.exec(path);
    if (shortFile) return guard(request, env, () => shortFileLink(request, env, shortFile[1]));
    if (path.startsWith('/api/')) return guard(request, env, () => api(request, env, ctx, url));
    return new Response('Not found', { status: 404 });
  },

  // Only runs if you add a cron trigger to wrangler.jsonc
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      ensureSchema(env)
        .then(() => purgeExpired(env, Date.now()))
        .then(({ rowCount, fileCount }) =>
          console.log(`purge: ${rowCount} rows, ${fileCount} files`),
        ),
    );
  },
};

// Applies the rate limit and turns errors into answers
async function guard(request, env, handle) {
  try {
    if (await isRateLimited(request, env)) {
      const response = errorResponse(429, 'Too many requests. Wait a minute and try again.');
      response.headers.set('retry-after', '60');
      return response;
    }
    return await handle();
  } catch (err) {
    if (err instanceof HttpError) return errorResponse(err.status, err.message);
    console.error('Unhandled error', err);
    return errorResponse(500, 'Something went wrong on the server.');
  }
}

async function api(request, env, ctx, url) {
  if (url.pathname === LOGIN_PATH) return handleLogin(request, env, url);
  if (!(await isUnlocked(request, env))) {
    const answer = { error: 'Enter the password to open this board.', locked: true };
    return json(answer, { status: 401 });
  }
  await ensureSchema(env);
  if (request.method === 'GET' && url.pathname === '/api/items') purgeIfDue(env, ctx);
  return route(request, env, url);
}

async function shortFileLink(request, env, id) {
  if (!READ_METHODS.has(request.method)) throw new HttpError(405, 'Method not allowed.');
  if (!(await isUnlocked(request, env))) {
    return new Response(null, {
      status: 302,
      headers: { location: '/', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
    });
  }
  await ensureSchema(env);
  return getFile(env, id, Date.now(), true, request.headers.get('range'));
}

function exampleItem(example, now) {
  const createdAt = now - example.age * MINUTE_MS;
  const item = {
    id: example.id,
    kind: example.kind,
    name: example.name ?? null,
    mime: example.mime ?? null,
    size: example.size,
    createdAt,
    expiresAt: expiryFrom(createdAt),
    x: example.x,
    y: example.y,
    mine: false,
    preview: false,
  };
  if (example.kind === 'text') item.content = example.content;
  return item;
}

// The example board is read from files in public/example, so it needs no database and never expires
async function exampleBoard(request, env, url, path) {
  const isReading = READ_METHODS.has(request.method);
  const asset = (assetPath) => env.ASSETS.fetch(new Request(new URL(assetPath, url), request));
  if (path === '/' || path === '/index.html') {
    return isReading ? asset('/') : errorResponse(405, 'Method not allowed.');
  }
  if (!path.startsWith('/api/')) return asset(path + url.search);
  if (!isReading) return errorResponse(403, EXAMPLE_MESSAGE);

  const board = await env.ASSETS.fetch(new Request(new URL(`${EXAMPLE_PATH}/board.json`, url)));
  if (!board.ok) return errorResponse(404, 'Not found.');
  const { items } = await board.json();
  if (path === '/api/items') {
    // Rounded to the minute, so the times don't change between two checks
    const now = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
    return json({ items: items.map((item) => exampleItem(item, now)) });
  }
  const [, id, part] = ITEM_PATH.exec(path) || [];
  const item = items.find((candidate) => candidate.id === id && candidate.kind === 'file');
  if (!item || part !== '/blob') return errorResponse(404, 'File not found.');
  return exampleFile(request, env, url, item);
}

async function exampleFile(request, env, url, item) {
  const file = await env.ASSETS.fetch(
    new Request(new URL(`${EXAMPLE_PATH}/files/${item.file}`, url), {
      method: request.method,
      headers: request.headers,
    }),
  );
  if (!file.ok && file.status !== 304) return errorResponse(404, 'File not found.');
  const mime = cleanMime(item.mime);
  const headers = new Headers(file.headers);
  setFilePolicy(headers, mime);
  setDisposition(headers, mime, item.name, url.searchParams.has('download'));
  headers.set('cache-control', 'public, max-age=3600');
  headers.set('accept-ranges', 'bytes');

  // Cloudflare's static files ignore Range, so the part is cut out here
  const rangeHeader = file.status === 200 ? request.headers.get('range') : null;
  if (!rangeHeader) return new Response(file.body, { status: file.status, headers });
  const whole = await file.arrayBuffer();
  const answer = (body, status) =>
    new Response(request.method === 'HEAD' ? null : body, { status, headers });
  const range = parseRange(rangeHeader, whole.byteLength);
  if (!range) return answer(whole, 200);
  if (!range.isValid) return rangeNotSatisfiable(whole.byteLength);
  headers.set('content-range', `bytes ${range.start}-${range.end}/${whole.byteLength}`);
  headers.set('content-length', String(range.end - range.start + 1));
  return answer(whole.slice(range.start, range.end + 1), 206);
}

function route(request, env, url) {
  const now = Date.now();
  const { method } = request;
  if (url.pathname === '/api/items') {
    if (method === 'GET') return handleList(request, env, now);
    if (method === 'POST') return handleCreateText(request, env, now);
    throw new HttpError(405, 'Method not allowed.');
  }
  if (url.pathname === '/api/items/upload') {
    if (method === 'POST' || method === 'PUT') return handleUpload(request, env, now);
    throw new HttpError(405, 'Method not allowed.');
  }

  const match = ITEM_PATH.exec(url.pathname);
  if (!match) throw new HttpError(404, 'Not found.');
  const [, id, part] = match;
  if (part === '/blob' && READ_METHODS.has(method)) {
    const forceDownload = url.searchParams.has('download');
    return getFile(env, id, now, forceDownload, request.headers.get('range'));
  }
  if (part === '/preview' && READ_METHODS.has(method)) return getPreview(env, id, now);
  if (part === '/preview' && method === 'PUT') return handlePreview(request, env, id, now);
  if (!part && method === 'PATCH') return handleChange(request, env, id, now);
  if (!part && method === 'DELETE') return handleDelete(request, env, id);
  throw new HttpError(405, 'Method not allowed.');
}

async function handleChange(request, env, id, now) {
  const changes = await readJson(request, MAX_JSON_CHARS);
  const viewer = ownerOf(request);
  const saved =
    'text' in changes
      ? await updateText(env, id, changes.text, now, viewer)
      : await updatePosition(env, id, changes, now, viewer);
  return json({ ok: true, ...saved });
}

async function handleDelete(request, env, id) {
  await deleteItem(env, id, ownerOf(request));
  return json({ ok: true });
}

async function handlePreview(request, env, id, now) {
  const size = Number(sentLength(request));
  const mime = cleanMime(request.headers.get('content-type'));
  await setPreview(env, id, bodyOfLength(request, size), size, mime, ownerOf(request), now);
  return json({ ok: true });
}

// Some browsers leave Content-Length out, so the page sends the size in a header of its own too
const sentLength = (request) =>
  request.headers.get('content-length') || request.headers.get('x-file-size');

// R2 only takes a stream when it knows how long it will be
function bodyOfLength(request, size) {
  if (!request.body || !(size > 0)) return request.body;
  return request.body.pipeThrough(new FixedLengthStream(size));
}

async function handleList(request, env, now) {
  const items = await listItems(env, now, ownerOf(request));
  const body = JSON.stringify({ items });
  const etag = await weakEtag(body);
  const headers = { etag, 'cache-control': 'no-cache' };
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, {
    headers: {
      ...headers,
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  });
}

async function handleCreateText(request, env, now) {
  const { text, x, y } = await readJson(request, MAX_JSON_CHARS);
  const item = await createText(env, text, { x, y }, requireOwner(request), now);
  return json({ item }, { status: 201 });
}

async function handleUpload(request, env, now) {
  const { headers } = request;
  const length = sentLength(request);
  if (!length) throw new HttpError(411, 'Content-Length header is required.');
  const size = Number(length);
  if (!Number.isInteger(size) || size < 0) throw new HttpError(400, 'Invalid Content-Length.');

  const lines = headers.get('x-line-count') || '';
  const file = {
    name: uploadName(headers.get('x-file-name')),
    mime: cleanMime(headers.get('content-type')),
    size,
    lines: LINE_COUNT_PATTERN.test(lines) ? lines : null,
  };
  const pos = { x: headers.get('x-pos-x'), y: headers.get('x-pos-y') };
  const owner = requireOwner(request);
  const item = await createFile(env, bodyOfLength(request, size), file, pos, owner, now);
  return json({ item }, { status: 201 });
}

function uploadName(header) {
  if (!header) return 'file';
  try {
    return sanitiseFilename(decodeURIComponent(header));
  } catch {
    throw new HttpError(400, 'Invalid X-File-Name header.');
  }
}

function requireOwner(request) {
  const owner = ownerOf(request);
  if (!owner) throw new HttpError(400, 'Missing or invalid X-Owner header.');
  return owner;
}

async function readJson(request, maxChars) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new HttpError(415, 'Send a JSON body.');
  }
  const length = request.headers.get('content-length');
  if (!length) throw new HttpError(411, 'Content-Length header is required.');
  if (!(Number(length) <= maxChars)) throw new HttpError(413, 'Request body is too large.');
  const raw = await request.text();
  if (raw.length > maxChars) throw new HttpError(413, 'Request body is too large.');
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Falls through to the same answer as JSON that isn't an object
  }
  throw new HttpError(400, 'Invalid JSON.');
}

// The last group of characters is invisible and turns text around. It can make "invoicefdp.exe"
// look like "invoiceexe.pdf"
function sanitiseFilename(name) {
  const cleaned = name
    .replace(/[\\/]/g, '_')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, 200);
  return cleaned || 'file';
}

// Made by madebyazan. MIT licence, see LICENSE.
