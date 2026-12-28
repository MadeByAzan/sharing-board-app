// Sharing Board. Copyright (c) 2026 madebyazan, https://madebyazan.com/?from=github. MIT licence: keep this notice.

import settings from '/settings.js';
import { safeSettings, expiryWords } from '/settings-safe.js';

const SETTINGS = safeSettings(settings);
const REPO_LINK = 'https://github.com/madebyazan/sharing-board-app';

// Colours go on before the page is shown, so it never flashes the default ones
applyColours(SETTINGS.colours);
document.documentElement.classList.remove('loading');

// While the password screen is up, nothing typed, pasted or dropped may reach the board behind it
let locked = false;
for (const type of ['keydown', 'paste', 'dragenter', 'dragover', 'drop']) {
  window.addEventListener(
    type,
    (event) => {
      if (!locked) return;
      event.stopImmediatePropagation();
      if (type.startsWith('dr')) event.preventDefault();
    },
    true,
  );
}

const MEGABYTE = 1024 * 1024;

// Checking for new items
const POLL_MS = SETTINGS.checkForNewItemsEverySeconds * 1000;
const SLOW_POLL_MS = Math.max(30_000, POLL_MS);
const SLOW_POLL_AFTER_MS = 3 * 60_000;
const IDLE_AFTER_MS = 3 * 60_000;
const RETURN_FRESH_MS = 2000;
const STALE_MAX_MS = 10_000;
const REFRESH_SPIN_MS = 1000;
const NET_ERROR_WAIT_MS = 2000;
const TOAST_MS = 3200;

// Telling a person's mouse from a script or a jiggling desk
const MIN_MOVE_PX = 8;
const MIN_MOVE_GAP_MS = 40;
const PATH_SAMPLES = 5;
const MIN_PATH_TURN_RADIANS = 0.5;

// The board is a fixed size, so the layout is the same on every device
const BOARD_WIDTH = 8000;
const BOARD_HEIGHT = 6000;
const HOME_WIDTH = 1600;
const HOME_HEIGHT = 1200;
const BOARD_EDGE_PX = 8;

// These match the sizes in style.css
const NOTE_SIZE = 200;
const FOLDER_WIDTH = 200;
const FOLDER_HEIGHT = 156;
const PICTURE_WIDTH = 240;
const PICTURE_HEIGHT = 160;

// Zoom and gestures
const MIN_SCALE = 0.2;
const MAX_SCALE = 2;
const ZOOM_STEP = 1.2;
const EDITOR_ZOOM_MAX = 1.5;
const EDITOR_TOP_PX = 76;
const EDITOR_GRACE_MS = 400;
const EDIT_ZOOM_BELOW = 0.8;
const FIT_SIDE_PX = 16;
const FIT_BOTTOM_PX = 72;
const SETTLE_MS = 220;
const PAN_START_PX = 4;
const DRAG_THRESHOLD_PX = 4;
const PINCH_MIN_DISTANCE = 48;
const PINCH_DEAD_ZONE_PX = 16;
const TAP_MAX_MS = 600;
const HOLD_DRAG_MS = 300;

// Notes, files and previews
const NOTE_CHAR_LIMIT = SETTINGS.maxNoteCharacters;
const TEXT_OPEN_MAX_BYTES = 5 * MEGABYTE;
const TEXT_CHECK_MAX_BYTES = 5 * MEGABYTE;
const VIEW_CODE_LINES = 10_000;
const VIEW_LINE_CHARS = 2000;
const VIEW_TEXT_BYTES = MEGABYTE;
const PREVIEW_MAX_PX = 640;
const PREVIEW_MAX_BYTES = 560 * 1024;
const SMALL_ORIGINAL_BYTES = 150 * 1024;
const COPY_MAX_SIDE = 2048;
const COPY_TIMEOUT_MS = 60_000;
const BUILT_IN_PICTURES_MAX = 40;

// PreviewPad, the viewer for text, code and web files
const PREVIEWPAD_ORIGIN = 'https://previewpad.azan.uk';
const PREVIEWPAD_MAX_BYTES = 5 * MEGABYTE;
const PREVIEWPAD_EDITOR_MAX_BYTES = 2 * MEGABYTE;
const PREVIEWPAD_WAIT_MS = 8000;

const OWN_ITEM_TYPE = 'application/x-sharing-board-item';

const $ = (selector) => document.querySelector(selector);
const viewport = $('#viewport');
const board = $('#board');
const ui = {
  empty: $('#empty'),
  status: $('#status'),
  refresh: $('#refresh'),
  addText: $('#add-text'),
  fileInput: $('#file-input'),
  share: $('#share'),
  paste: $('#paste'),
  dropOverlay: $('#drop-overlay'),
  toasts: $('#toasts'),
  menu: $('#ctx-menu'),
  zoomOut: $('#zoom-out'),
  zoomIn: $('#zoom-in'),
  zoomReset: $('#zoom-reset'),
  zoomLabel: $('#zoom-label'),
  viewer: $('#viewer'),
};

let items = [];
const nodes = new Map();
let etag = null;
let pollTimer = null;
let lastChangeAt = Date.now();
let lastFetchAt = 0;
let pendingFetch = null;
let refetchNeeded = false;
let idleTimer = null;
let staleTimer = null;
let isIdle = false;
let draggingId = null;
let panX = 0;
let panY = 0;
let panning = false;
let scale = 1;
let viewMovedByUser = false;
let firstFitDone = false;
let pinchStart = null;
let lastPinchAt = 0;
let settleTimer = null;
let lastPointerAt = 0;
let lastPointerType = '';
let editorOpenedAt = 0;
let menuLocked = false;
let menuUploadTarget = null;
let waitingCard = null;
let waitingTimer = null;
let selectedId = null;
let editor = null;
let lastPointer = { x: 30, y: 30 };

// localStorage throws when the browser blocks it, for example in some private windows
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

// True once per browser. Without storage it stays false, or the tip would show every time
function isFirstTime(key) {
  return !readStorage(key) && writeStorage(key, '1');
}

// A random token that stands for this browser. The server compares it before it lets
// anyone move, edit or delete an item
const OWNER_KEY = 'sharing-board-owner';
const owner = loadOwnerToken();
const OWNER_HEADERS = { 'X-Owner': owner };

function loadOwnerToken() {
  const saved = readStorage(OWNER_KEY);
  if (saved && /^[A-Za-z0-9_-]{16,64}$/.test(saved)) return saved;
  const token = crypto.randomUUID();
  writeStorage(OWNER_KEY, token);
  return token;
}

const contentCheck = SETTINGS.checkAdultContent ? window.ExplicitCheck : null;
const BOARD_PATH = location.pathname.replace(/\/$/, '');
const API = `${BOARD_PATH}/api`;
const canDelete = (item) =>
  !!item && (item.mine || (SETTINGS.anyoneCanDelete && BOARD_PATH !== '/example'));
const canMove = (item) => !!item && item.mine;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clampPercent = (value) => clamp(value, 0, 100);

function clampToBoard(xPercent, yPercent, width, height) {
  const maxX = Math.max(0, ((BOARD_WIDTH - width - BOARD_EDGE_PX) / BOARD_WIDTH) * 100);
  const maxY = Math.max(0, ((BOARD_HEIGHT - height - BOARD_EDGE_PX) / BOARD_HEIGHT) * 100);
  return { x: clamp(xPercent, 0, maxX), y: clamp(yPercent, 0, maxY) };
}

// Keeps the board covering the screen, or centres it when it is smaller than the screen
function limitPan(offset, viewSize, boardSize) {
  if (boardSize <= viewSize) return (viewSize - boardSize) / 2;
  return clamp(offset, viewSize - boardSize, 0);
}

function setPan(x, y) {
  // A note near the edge has to move clear of the phone keyboard, so the limits are off for it
  const unbounded = !!(editor && editor.view);
  panX = unbounded ? x : limitPan(x, window.innerWidth, BOARD_WIDTH * scale);
  panY = unbounded ? y : limitPan(y, window.innerHeight, BOARD_HEIGHT * scale);
  board.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
  board.style.setProperty('--inv-scale', String(1 / scale));
  board.classList.toggle('far', scale < 0.5);

  // will-change is only on while the board moves. Left on, it keeps zoomed text and pictures blurry
  board.classList.add('moving');
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    board.classList.remove('moving');
    sharpenImages();
  }, SETTLE_MS);
  closeMenu();
}

// Swaps a small preview for the original once it is shown bigger than the preview's own pixels
function sharpenImages() {
  const pixelRatio = window.devicePixelRatio || 1;
  for (const node of nodes.values()) {
    const item = node._item;
    const img = node.querySelector('img');
    if (!item || !img || !item.preview || node.dataset.full || !img.naturalWidth) continue;
    const rect = img.getBoundingClientRect();
    const isOffScreen =
      rect.right < 0 ||
      rect.bottom < 0 ||
      rect.left > window.innerWidth ||
      rect.top > window.innerHeight;
    if (isOffScreen || rect.width * pixelRatio <= img.naturalWidth * 1.15) continue;
    node.dataset.full = '1';

    // Decoded off the page first, so the card never goes blank while a large photo loads
    const full = new Image();
    full.src = `${API}/items/${item.id}/blob`;
    full
      .decode()
      .then(() => {
        img.src = full.src;
      })
      .catch(() => {});
  }
}

function updateZoomLabel() {
  if (ui.zoomLabel) ui.zoomLabel.textContent = `${Math.round(scale * 100)}%`;
}

// Never so far out that the board stops filling the screen
const minScale = () =>
  Math.max(MIN_SCALE, window.innerWidth / BOARD_WIDTH, window.innerHeight / BOARD_HEIGHT);
const homeScale = () =>
  Math.max(
    minScale(),
    Math.min(MAX_SCALE, Math.max(window.innerWidth / HOME_WIDTH, window.innerHeight / HOME_HEIGHT)),
  );

function setScale(wantedScale, focusClientX, focusClientY) {
  viewMovedByUser = true;
  const nextScale = clamp(wantedScale, minScale(), MAX_SCALE);
  if (nextScale === scale) return;
  // The point under the cursor or between the fingers stays where it is
  const boardX = (focusClientX - panX) / scale;
  const boardY = (focusClientY - panY) / scale;
  scale = nextScale;
  setPan(focusClientX - boardX * scale, focusClientY - boardY * scale);
  updateZoomLabel();
}

function zoomBy(factor, focusClientX, focusClientY) {
  setScale(
    scale * factor,
    focusClientX ?? window.innerWidth / 2,
    focusClientY ?? window.innerHeight / 2,
  );
}

function showHome() {
  scale = homeScale();
  setPan(
    (window.innerWidth - BOARD_WIDTH * scale) / 2,
    (window.innerHeight - BOARD_HEIGHT * scale) / 2,
  );
  updateZoomLabel();
}
function itemBounds() {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    const node = nodes.get(item.id);
    const x = (item.x / 100) * BOARD_WIDTH;
    const y = (item.y / 100) * BOARD_HEIGHT;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + (node ? node.offsetWidth : NOTE_SIZE));
    maxY = Math.max(maxY, y + (node ? node.offsetHeight : NOTE_SIZE));
  }
  return minX < Infinity ? { minX, minY, maxX, maxY } : null;
}

function fitView() {
  const bounds = itemBounds();
  if (!bounds) return showHome();
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  const availableWidth = viewWidth - 2 * FIT_SIDE_PX;
  const availableHeight = viewHeight - EDITOR_TOP_PX - FIT_BOTTOM_PX;
  const fit = Math.min(
    availableWidth / (bounds.maxX - bounds.minX),
    availableHeight / (bounds.maxY - bounds.minY),
  );
  scale = Math.max(minScale(), Math.min(homeScale(), fit));
  setPan(
    FIT_SIDE_PX + availableWidth / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    EDITOR_TOP_PX + availableHeight / 2 - ((bounds.minY + bounds.maxY) / 2) * scale,
  );
  updateZoomLabel();
}

function zoomToEditor(xPercent, yPercent) {
  const fit = Math.min(window.innerWidth * 0.8, window.innerHeight * 0.45) / NOTE_SIZE;
  scale = Math.max(scale, Math.min(EDITOR_ZOOM_MAX, fit));
  const x = (xPercent / 100) * BOARD_WIDTH + NOTE_SIZE / 2;
  const y = (yPercent / 100) * BOARD_HEIGHT;
  setPan(window.innerWidth / 2 - x * scale, EDITOR_TOP_PX - y * scale);
  updateZoomLabel();
}

function restoreView(view) {
  if (!view) return;
  scale = view.scale;
  setPan(view.panX, view.panY);
  updateZoomLabel();
}

function centreOn(xPercent, yPercent, width, height) {
  const x = (xPercent / 100) * BOARD_WIDTH + width / 2;
  const y = (yPercent / 100) * BOARD_HEIGHT + height / 2;
  setPan(window.innerWidth / 2 - x * scale, window.innerHeight / 2 - y * scale);
}

const isTouchScreen = () => window.matchMedia('(hover: none)').matches;
const touchDistance = (first, second) =>
  Math.max(
    PINCH_MIN_DISTANCE,
    Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
  );

// Pinching uses touch events: Safari only lets a page stop its own zoom from these
window.addEventListener(
  'touchstart',
  (event) => {
    if (event.touches.length < 2) return;
    event.preventDefault();
    lastPinchAt = Date.now();
    pinchStart = ui.viewer.hidden
      ? { distance: touchDistance(event.touches[0], event.touches[1]), scale, zooming: false }
      : null;
  },
  { capture: true, passive: false },
);
window.addEventListener(
  'touchmove',
  (event) => {
    if (event.touches.length < 2) return;
    if (event.cancelable) event.preventDefault();
    if (!pinchStart) return;
    const [first, second] = [event.touches[0], event.touches[1]];
    const distance = touchDistance(first, second);
    lastPinchAt = Date.now();
    // Two resting fingers wobble a little, so nothing zooms until they have clearly moved
    if (!pinchStart.zooming) {
      if (Math.abs(distance - pinchStart.distance) < PINCH_DEAD_ZONE_PX) return;
      pinchStart = { distance, scale, zooming: true };
    }
    setScale(
      pinchStart.scale * (distance / pinchStart.distance),
      (first.clientX + second.clientX) / 2,
      (first.clientY + second.clientY) / 2,
    );
  },
  { capture: true, passive: false },
);
const endPinch = (event) => {
  if (event.touches.length >= 2 || !pinchStart) return;
  pinchStart = null;
  lastPinchAt = Date.now();
};
window.addEventListener('touchend', endPinch, true);
window.addEventListener('touchcancel', endPinch, true);
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

function toPercent(clientX, clientY) {
  const rect = board.getBoundingClientRect();
  return {
    x: clampPercent(((clientX - rect.left) / rect.width) * 100),
    y: clampPercent(((clientY - rect.top) / rect.height) * 100),
  };
}

function place(node, x, y) {
  node.style.left = `${x}%`;
  node.style.top = `${y}%`;
}

// Where to put something of this size so that it lands in the middle of the screen
function viewCentreFor(width, height) {
  const centre = toPercent(window.innerWidth / 2, window.innerHeight / 2);
  return {
    x: clampPercent(centre.x - (width / 2 / BOARD_WIDTH) * 100),
    y: clampPercent(centre.y - (height / 2 / BOARD_HEIGHT) * 100),
  };
}

function occupiedRects(ignoredNode = null) {
  return [...board.querySelectorAll('.item')]
    .filter((node) => node !== ignoredNode)
    .map((node) => ({
      x: node.offsetLeft,
      y: node.offsetTop,
      width: node.offsetWidth,
      height: node.offsetHeight,
    }));
}

function overlaps(a, b, gap = 0) {
  return (
    a.x + a.width + gap > b.x &&
    a.x < b.x + b.width + gap &&
    a.y + a.height + gap > b.y &&
    a.y < b.y + b.height + gap
  );
}

// Looks for the nearest free place by walking outwards in square rings from the wanted one
function findFreeSpot(xPercent, yPercent, width, height, reserved = [], ignoredNode = null) {
  const GAP = 20;
  const STEP = 24;
  const MAX_RINGS = 70;
  const taken = occupiedRects(ignoredNode).concat(reserved);
  const isFree = (rect) =>
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + width <= BOARD_WIDTH &&
    rect.y + height <= BOARD_HEIGHT &&
    !taken.some((other) => overlaps(rect, other, GAP));
  const toSpot = (rect) => ({
    x: (rect.x / BOARD_WIDTH) * 100,
    y: (rect.y / BOARD_HEIGHT) * 100,
    rect,
  });

  const start = {
    x: clamp((xPercent / 100) * BOARD_WIDTH, 0, BOARD_WIDTH - width),
    y: clamp((yPercent / 100) * BOARD_HEIGHT, 0, BOARD_HEIGHT - height),
    width,
    height,
  };
  if (isFree(start)) return toSpot(start);
  for (let ring = 1; ring <= MAX_RINGS; ring++) {
    for (let i = -ring; i <= ring; i++) {
      const aroundRing = [
        [i, -ring],
        [i, ring],
        [-ring, i],
        [ring, i],
      ];
      for (const [column, row] of aroundRing) {
        const rect = { ...start, x: start.x + column * STEP, y: start.y + row * STEP };
        if (isFree(rect)) return toSpot(rect);
      }
    }
  }
  return toSpot(start);
}

// A card let go on top of another slides to the closest place beside it
function nearestClearSpot(node, pos) {
  const GAP = 8;
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const start = { x: (pos.x / 100) * BOARD_WIDTH, y: (pos.y / 100) * BOARD_HEIGHT, width, height };
  const taken = occupiedRects(node);
  const isClear = (x, y) =>
    x >= 0 &&
    y >= 0 &&
    x <= BOARD_WIDTH - width - BOARD_EDGE_PX &&
    y <= BOARD_HEIGHT - height - BOARD_EDGE_PX &&
    !taken.some((other) => overlaps({ x, y, width, height }, other));
  if (isClear(start.x, start.y)) return pos;

  // Only places that touch a nearby card's edge can be the closest ones
  const reach = Math.max(width, height) * 3;
  const columns = [start.x];
  const rows = [start.y];
  for (const near of taken.filter((other) => overlaps(start, other, reach))) {
    columns.push(near.x - width - GAP, near.x + near.width + GAP);
    rows.push(near.y - height - GAP, near.y + near.height + GAP);
  }
  const spots = columns.flatMap((x) =>
    rows.map((y) => ({ x, y, distance: Math.hypot(x - start.x, y - start.y) })),
  );
  spots.sort((a, b) => a.distance - b.distance);
  const best = spots.find((spot) => isClear(spot.x, spot.y));
  if (best) return { x: (best.x / BOARD_WIDTH) * 100, y: (best.y / BOARD_HEIGHT) * 100 };
  return findFreeSpot(pos.x, pos.y, width, height, [], node);
}

function flashNode(id) {
  const node = nodes.get(id);
  if (!node) return;
  node.classList.remove('just-added');
  // Reading the width makes the browser notice the class went, so the animation starts again
  void node.offsetWidth;
  node.classList.add('just-added');
  setTimeout(() => node.classList.remove('just-added'), 2400);
}

function fileFamily(name, mime) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (isImageLike(name, mime)) return 'image';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (/^(zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(ext)) return 'archive';
  if ((mime || '').startsWith('audio/') || /^(mp3|wav|m4a|flac|ogg|aac)$/.test(ext)) return 'audio';
  if ((mime || '').startsWith('video/') || /^(mp4|mov|mkv|webm|avi)$/.test(ext)) return 'video';
  if (/^(doc|docx|pages|rtf|odt|txt|md)$/.test(ext)) return 'doc';
  if (/^(xls|xlsx|csv|numbers|ods)$/.test(ext)) return 'sheet';
  if (/^(ppt|pptx|key|odp)$/.test(ext)) return 'slides';
  if (/^(js|ts|py|json|html|css|sh|java|c|cpp|go|rs|swift|kt|rb|php|sql|yml|yaml|xml)$/.test(ext)) {
    return 'code';
  }
  return 'other';
}

const IMAGE_EXT = /\.(png|jpe?g|jfif|gif|webp|avif|apng|svg|bmp|ico|heic|heif|tiff?)$/i;
const WEB_SAFE_IMAGE = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
const MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  apng: 'image/apng',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  zip: 'application/zip',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

function mimeFor(name, type) {
  if (type) return type;
  return MIME_BY_EXT[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
}

function isTextLike(name, mime) {
  return (
    /^(text\/|application\/(json|xml|javascript|x-javascript|x-sh|x-python|sql|yaml|x-yaml|toml)$)/.test(
      mime || '',
    ) ||
    /\.(txt|md|markdown|csv|tsv|log|json|html?|css|m?js|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|sh|sql|ya?ml|xml|toml|ini|env)$/i.test(
      name || '',
    )
  );
}
function isImageLike(name, mime) {
  return (mime || '').startsWith('image/') || IMAGE_EXT.test(name || '');
}

function wantsPreview(size, mime) {
  return mime !== 'image/gif' && (size > SMALL_ORIGINAL_BYTES || !WEB_SAFE_IMAGE.test(mime || ''));
}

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

function extensionOf(name, mime) {
  const dot = name.lastIndexOf('.');
  if (dot > 0 && dot < name.length - 1) return name.slice(dot + 1).slice(0, 5);
  return (mime || '').startsWith('text/') ? 'txt' : 'file';
}

// Each colour is dark enough for white text
const FOLDER_COLOURS = {
  pdf: '#d12e17',
  doc: '#2557b8',
  docx: '#1f4fa8',
  odt: '#3e5fa0',
  rtf: '#4a5d8c',
  pages: '#b5541a',
  txt: '#5b5f68',
  md: '#3d4a5c',
  log: '#6b5b4e',
  csv: '#2a7a4a',
  tsv: '#2f6b55',
  xls: '#1e6e3e',
  xlsx: '#217346',
  // extensionOf cuts long extensions to five letters, so this is .numbers
  numbe: '#2d7a2e',
  ods: '#3a6e2a',
  ppt: '#c0401c',
  pptx: '#b7472a',
  key: '#1f6fb8',
  odp: '#9c4a1e',
  zip: '#7c58e6',
  rar: '#6a3fb5',
  '7z': '#5a4fcf',
  tar: '#7046b0',
  gz: '#8a4fc0',
  tgz: '#7a52b8',
  bz2: '#6d4aa8',
  xz: '#7b45a0',
  mp3: '#c0267a',
  wav: '#a8296b',
  m4a: '#b0306f',
  flac: '#8f2e7a',
  ogg: '#9a3a6e',
  aac: '#b5376a',
  mp4: '#0f7280',
  mov: '#1c6b8c',
  mkv: '#136a6a',
  webm: '#1d7a70',
  avi: '#2a6478',
  html: '#ba5c0a',
  htm: '#b0560c',
  css: '#1379c9',
  scss: '#b03a73',
  js: '#6a7d2e',
  mjs: '#657a2a',
  jsx: '#2b7a99',
  ts: '#2f63b0',
  tsx: '#2b5ea8',
  json: '#7a6418',
  py: '#2b6a9a',
  rb: '#b0262a',
  go: '#00758f',
  rs: '#a34b1c',
  java: '#b0431e',
  kt: '#7348c8',
  swift: '#d1431c',
  c: '#4a5a8c',
  h: '#5a5a8c',
  cpp: '#3c5a99',
  cs: '#5c2d91',
  php: '#5a5f9e',
  sh: '#3d6b35',
  sql: '#9a5600',
  yml: '#8a3a3a',
  yaml: '#8a3a3a',
  xml: '#8a5a1a',
  toml: '#7a4a2a',
  ini: '#5a5a5a',
  env: '#4f6b3a',
  file: '#5f6368',
};

function folderColour(ext) {
  const key = ext.toLowerCase();
  if (FOLDER_COLOURS[key]) return FOLDER_COLOURS[key];
  // Anything not listed gets a colour of its own, the same one every time
  let hue = 0;
  for (const char of key) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return `hsl(${hue} 52% 30%)`;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function createSvgElement(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

function zipDrawing() {
  const svg = createSvgElement('svg', {
    class: 'folder-zip',
    viewBox: '0 0 80 117',
    'aria-hidden': 'true',
  });
  svg.append(createSvgElement('polygon', { class: 'zip-gap', points: '6.2,-2 73.8,-2 40,53' }));
  for (const [y, left, right] of [
    [8, 15, 65],
    [16, 20, 60],
    [24, 25, 55],
    [32, 30, 50],
    [40, 35, 45],
  ]) {
    let path = `M${left} ${y}`;
    for (let x = left; x + 6 <= right; x += 6) path += x === left ? 'q3 -2.4 6 0' : 't6 0';
    svg.append(createSvgElement('path', { class: 'zip-scribble', d: path }));
  }
  svg.append(
    createSvgElement('path', { class: 'zip-teeth', d: 'M10.2 2L40 51M69.8 2L40 51M40 57V117' }),
    createSvgElement('rect', {
      class: 'zip-pull',
      x: '32',
      y: '43',
      width: '16',
      height: '24',
      rx: '6',
    }),
    createSvgElement('rect', {
      class: 'zip-hole',
      x: '36.5',
      y: '48',
      width: '7',
      height: '10',
      rx: '2.5',
    }),
  );
  return svg;
}

function buildFolder(host, name, mime, sizeText) {
  const ext = extensionOf(name, mime);
  host.classList.add('folder');
  host.style.setProperty('--fc', folderColour(ext));
  const tab = createElement('span', 'ext', ext);
  const papers = createElement('div', 'folder-papers');
  papers.append(document.createElement('i'), document.createElement('i'));
  const front = createElement('div', 'folder-front');
  const archive = fileFamily(name, mime || '') === 'archive';
  const dot = name.lastIndexOf('.');
  const nameEl = createElement('div', archive ? 'file-name split' : 'file-name');
  nameEl.title = name;
  nameEl.append(
    createElement('span', '', dot > 0 ? name.slice(0, dot) : name),
    createElement('span', '', dot > 0 ? name.slice(dot) : ''),
  );
  const sizeEl = createElement('div', 'file-size', sizeText);
  front.append(nameEl, sizeEl);
  const ring = createSvgElement('svg', {
    class: 'folder-ring',
    viewBox: '0 0 200 156',
    'aria-hidden': 'true',
  });
  ring.append(
    createSvgElement('path', { class: 'ring-line' }),
    createSvgElement('path', { class: 'ring-gap' }),
  );
  host.append(ring, createElement('div', 'folder-back'), tab, papers, front);
  if (archive) host.append(zipDrawing());
  return { front, nameEl, sizeEl };
}

function progressBar() {
  const bar = createElement('div', 'bar');
  const fill = document.createElement('span');
  bar.append(fill);
  return { bar, fill };
}

// Draws the selection outline around the folder, whose tab is as wide as its file type
function fitFolderRing(node) {
  const ring = node.querySelector(':scope > .folder-ring');
  const tab = node.querySelector(':scope > .ext');
  if (!ring || !tab) return;
  const tabRight = 8 + tab.offsetWidth;
  const outline =
    'M8 24a10 10 0 0 1 10-10h174a10 10 0 0 1 10 10v114a10 10 0 0 1-10 10H18a10 10 0 0 1-10-10Z' +
    `M8 26V9a9 9 0 0 1 9-9H${tabRight - 16}L${tabRight} 26Z` +
    'M0 52a12 12 0 0 1 12-12h176a12 12 0 0 1 12 12v92a12 12 0 0 1-12 12H12a12 12 0 0 1-12-12Z';
  for (const path of ring.children) path.setAttribute('d', outline);
}

function reportError(message, err) {
  if (err) console.error(err);
  toast(message, 'error');
  setStatus('error', message);
}

function toast(message, kind = '') {
  const node = createElement('div', `toast ${kind}`.trim());
  node.innerHTML = iconSvg({ error: 'alert', success: 'check' }[kind] || 'info');
  node.appendChild(createElement('span', '', message));
  ui.toasts.appendChild(node);
  setTimeout(() => node.remove(), TOAST_MS);
}

let errorTimer = 0;
function setStatus(state, problem = '') {
  if (state === 'ok' || state === 'error') clearTimeout(errorTimer);
  ui.status.className = `status ${state}`;
  if (state === 'error') {
    const when = timeInSentence(Date.now());
    ui.status.title = `Problem at ${when}: ${problem || 'the board could not be reached.'}`;
    return;
  }
  ui.status.title = { ok: 'Connected', idle: 'Idle' }[state] || '';
}

const showingProblem = () => ui.status.classList.contains('error');

function problemText(err) {
  if (!navigator.onLine) return 'You’re offline.';
  if (err instanceof TypeError) return 'Can’t reach the server. Check your connection.';
  return (err && err.message) || 'Something went wrong.';
}

function setLocked(shouldLock) {
  locked = shouldLock;
  $('#lock').hidden = !shouldLock;
  for (const node of document.body.children) {
    if (node.id !== 'lock' && node.id !== 'toasts') node.inert = shouldLock;
  }
}

function lockBoard() {
  if (locked) return;
  clearTimeout(pollTimer);
  if (!ui.viewer.hidden) closeViewer();
  setLocked(true);
  etag = null;
  applyItems([]);
  $('#lock-problem').textContent = '';
  $('#lock-input').value = '';
  $('#lock-input').focus();
}

async function unlockBoard(event) {
  event.preventDefault();
  const button = $('#lock-open');
  const problem = $('#lock-problem');
  button.disabled = true;
  problem.textContent = '';
  try {
    const response = await fetch(`${API}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('#lock-input').value, keep: $('#lock-keep').checked }),
    });
    if (!response.ok) throw new Error(await readError(response));
    $('#lock-input').value = '';
    setLocked(false);
    firstFitDone = false;
    fetchItems({ force: true });
  } catch (err) {
    problem.textContent = problemText(err);
    $('#lock-input').select();
  } finally {
    button.disabled = false;
  }
}

async function readError(response) {
  if (response.status === 401) lockBoard();
  try {
    const data = await response.json();
    if (data && data.error) return data.error;
  } catch {
    // Not JSON, for example an error page from the network in between
  }
  return `Request failed (${response.status})`;
}

// Moves or edits an item on the server
async function patchItem(id, changes) {
  const response = await fetch(`${API}/items/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...OWNER_HEADERS },
    body: JSON.stringify(changes),
  });
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

function createElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pollInterval() {
  return Date.now() - lastChangeAt > SLOW_POLL_AFTER_MS ? SLOW_POLL_MS : POLL_MS;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (locked) return;
  if (document.hidden || isIdle) {
    if (!showingProblem()) setStatus('idle');
    return;
  }
  pollTimer = setTimeout(() => fetchItems(), pollInterval());
}

// A tab nobody is using stops asking the server for news, which keeps the board inside
// Cloudflare's free allowance
function armIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(goIdle, IDLE_AFTER_MS);
}

function goIdle() {
  if (isIdle || document.hidden) return;
  if (uploadsRunning || uploadQueue.length) {
    armIdleTimer();
    return;
  }
  isIdle = true;
  clearTimeout(pollTimer);
  if (!showingProblem()) setStatus('idle');
}

function wakeFromIdle() {
  if (!isIdle) return;
  isIdle = false;
  if (!document.hidden) {
    setStatus('ok');
    resumePolling();
  }
}

function resumePolling() {
  if (pendingFetch) return;
  const wait = pollInterval() - (Date.now() - lastFetchAt);
  clearTimeout(pollTimer);
  if (wait <= 0) refreshNow();
  else pollTimer = setTimeout(() => fetchItems(), wait);
}

function refreshNow() {
  if (Date.now() - lastFetchAt > pollInterval() && items.length) markStale();
  clearTimeout(pollTimer);
  fetchItems();
}

// After a long break the items may be gone, so they dim and ignore clicks until the news is in
function markStale() {
  board.classList.add('stale');
  closeMenu();
  deselectItem();
  clearTimeout(staleTimer);
  staleTimer = setTimeout(clearStale, STALE_MAX_MS);
}

function clearStale() {
  clearTimeout(staleTimer);
  board.classList.remove('stale');
}

function onReturn() {
  if (document.hidden) return;
  armIdleTimer();
  isIdle = false;
  if (pendingFetch) return;
  if (Date.now() - lastFetchAt > RETURN_FRESH_MS) refreshNow();
  else schedulePoll();
}

let lastMovePoint = null;
let lastActivityAt = -Infinity;
let humanConfirmed = false;
const recentPath = [];

// Scripts move the pointer in straight lines and jitter turns back on itself. A hand draws curves
function isPathCurved() {
  if (recentPath.length < PATH_SAMPLES) return false;
  let netTurn = 0;
  let totalTurn = 0;
  for (let i = 2; i < recentPath.length; i++) {
    const [start, middle, end] = recentPath.slice(i - 2, i + 1);
    const before = { x: middle.x - start.x, y: middle.y - start.y };
    const after = { x: end.x - middle.x, y: end.y - middle.y };
    const turn = Math.atan2(
      before.x * after.y - before.y * after.x,
      before.x * after.x + before.y * after.y,
    );
    netTurn += turn;
    totalTurn += Math.abs(turn);
  }
  return totalTurn >= MIN_PATH_TURN_RADIANS && Math.abs(netTurn) >= 0.55 * totalTurn;
}

function markActivity(event) {
  if (!event || event.isTrusted === false) return;

  if (event.type === 'pointermove') {
    const point = { x: event.clientX, y: event.clientY };
    if (lastMovePoint) {
      const moved = Math.hypot(point.x - lastMovePoint.x, point.y - lastMovePoint.y);
      if (moved < MIN_MOVE_PX) return;
    }
    lastMovePoint = point;
    recentPath.push(point);
    if (recentPath.length > PATH_SAMPLES) recentPath.shift();

    // Part pixels, pressure and tilt only come from real hardware
    const isRealPointer =
      point.x % 1 !== 0 || point.y % 1 !== 0 || event.pressure > 0 || event.tiltX || event.tiltY;
    if (isRealPointer) humanConfirmed = true;
    if (!humanConfirmed && !isPathCurved()) return;
  } else {
    humanConfirmed = true;
    recentPath.length = 0;
  }

  const now = Date.now();
  if (now - lastActivityAt < MIN_MOVE_GAP_MS) return;
  lastActivityAt = now;
  armIdleTimer();
  if (isIdle) wakeFromIdle();
}

// Only one request runs at a time. A forced call during one queues a single extra fetch, because
// the running one may have started before the change it is meant to show
async function fetchItems({ force = false } = {}) {
  if (pendingFetch) {
    if (force) refetchNeeded = true;
    return pendingFetch;
  }
  pendingFetch = loadItems(force);
  return pendingFetch;
}

async function loadItems(force) {
  try {
    const headers = { ...OWNER_HEADERS };
    if (etag && !force) headers['If-None-Match'] = etag;
    const response = await fetch(`${API}/items`, { headers, cache: 'no-store' });
    if (response.status === 401) {
      lockBoard();
      return;
    }
    if (response.status !== 304) {
      if (!response.ok) throw new Error(await readError(response));
      etag = response.headers.get('ETag');
      const data = await response.json();
      applyItems(data.items || []);
      if (!firstFitDone) {
        firstFitDone = true;
        if (!viewMovedByUser && !editor) fitView();
      }
    }
    lastFetchAt = Date.now();
    setStatus('ok');
  } catch (err) {
    lastFetchAt = 0;
    console.error(err);
    const problem = problemText(err);
    if (err instanceof TypeError && navigator.onLine) {
      // A reload cancels the request and lands here too, so wait before showing the red dot
      clearTimeout(errorTimer);
      errorTimer = setTimeout(() => setStatus('error', problem), NET_ERROR_WAIT_MS);
    } else {
      setStatus('error', problem);
    }
  } finally {
    pendingFetch = null;
    if (refetchNeeded) {
      refetchNeeded = false;
      fetchItems({ force: true });
    } else {
      clearStale();
      schedulePoll();
    }
  }
}

// Shows a change straight away, then checks it against the server
function applyLocalChange({ added = null, removedId = null } = {}) {
  lastChangeAt = Date.now();
  let next = items;
  if (removedId) next = next.filter((item) => item.id !== removedId);
  if (added) next = [...next.filter((item) => item.id !== added.id), added];
  applyItems(next);
  if (added) flashNode(added.id);
  etag = null;
  clearTimeout(pollTimer);
  fetchItems({ force: true });
}

function applyItems(next) {
  const fingerprint = (list) =>
    list.map((item) => `${item.id}:${item.x}:${item.y}:${item.editedAt || 0}`).join(',');
  if (fingerprint(items) !== fingerprint(next)) lastChangeAt = Date.now();
  items = next;
  render();
}

function markScrollingNote(node) {
  const pre = node.querySelector('pre');
  if (pre) node.classList.toggle('text-scrolls', pre.scrollHeight > pre.clientHeight + 1);
}

function nodeFor(item) {
  const existing = nodes.get(item.id);
  // A picture this browser couldn't show before may have a preview by now
  const canRetryPicture = existing && item.preview && existing.classList.contains('img-failed');
  if (existing && !canRetryPicture) return existing;

  const node = buildItem(item);
  nodes.set(item.id, node);
  if (existing) {
    if (existing.classList.contains('selected')) node.classList.add('selected');
    existing.replaceWith(node);
  } else {
    board.appendChild(node);
    markScrollingNote(node);
  }
  return node;
}

function render() {
  const shownIds = new Set();
  items.forEach((item, index) => {
    shownIds.add(item.id);
    const node = nodeFor(item);
    node._item = item;
    const wasEdited = node._content !== undefined && node._content !== item.content;
    if (item.kind === 'text' && wasEdited) {
      fillWithLinks(node.querySelector('pre'), item.content || '');
      markScrollingNote(node);
    }
    node._content = item.content;
    node.classList.toggle('being-edited', !!editor && !!editor.item && editor.item.id === item.id);
    if (draggingId !== item.id) place(node, item.x, item.y);
    node.style.zIndex = String(10 + index);
    node.classList.toggle('locked', !canMove(item));

    const img = item.preview && !node.dataset.full && node.querySelector('img');
    if (img && img.getAttribute('src').endsWith('/blob')) {
      img.src = `${API}/items/${item.id}/preview`;
    }
    updateMeta(node, item);
  });

  for (const [id, node] of nodes) {
    if (shownIds.has(id)) continue;
    if (selectedId === id) selectedId = null;
    nodes.delete(id);
    node.remove();
  }
  const isBusy = editor !== null || uploadsRunning + uploadQueue.length > 0 || waitingCard !== null;
  ui.empty.hidden = items.length > 0 || isBusy;
}

function selectItem(id, { toggle = true } = {}) {
  if (selectedId === id) {
    if (toggle) deselectItem();
    return;
  }
  if (selectedId) {
    const prev = nodes.get(selectedId);
    if (prev) prev.classList.remove('selected');
  }
  selectedId = id;
  const node = nodes.get(id);
  if (node) {
    node.classList.add('selected');
    if (node.classList.contains('folder')) fitFolderRing(node);
  }
  maybeShowMenuHint();
}
function deselectItem() {
  if (!selectedId) return;
  const node = nodes.get(selectedId);
  if (node) node.classList.remove('selected');
  selectedId = null;
}

function kindClassOf(item) {
  if (item.kind === 'text') return 'kind-text';
  if (isImageLike(item.name, item.mime)) return 'kind-image';
  return isTextLike(item.name, item.mime) ? 'kind-textfile' : 'kind-file';
}

function buildItem(item) {
  const kindClass = kindClassOf(item);
  const node = createElement('div', `item ${kindClass}`);
  node.dataset.id = item.id;
  if (kindClass === 'kind-text') {
    const pre = document.createElement('pre');
    fillWithLinks(pre, item.content || '');
    node.append(pre, createElement('div', 'item-meta'));
  } else if (kindClass === 'kind-image') {
    addPicture(node, item);
  } else {
    buildFolder(node, item.name || 'file', item.mime, formatBytes(item.size));
  }
  enableDrag(node);
  return node;
}

const isVectorImage = (item) => item.mime === 'image/svg+xml' || /\.svg$/i.test(item.name || '');

function pictureShape(ratio) {
  if (ratio > 1.25) return { name: 'aspect-landscape', box: [240, 160] };
  if (ratio < 0.8) return { name: 'aspect-portrait', box: [160, 220] };
  return { name: 'aspect-square', box: [200, 200] };
}

const SHAPE_CLASSES = ['aspect-landscape', 'aspect-portrait', 'aspect-square'];

function addPicture(node, item) {
  const isVector = isVectorImage(item);
  const img = document.createElement('img');
  img.alt = item.name || 'image';
  img.draggable = false;
  img.decoding = 'async';
  if (isVector && !item.preview) node.classList.add('is-vector');
  node.classList.add('aspect-landscape');

  img.addEventListener(
    'load',
    () => {
      const ratio = (img.naturalWidth || 4) / (img.naturalHeight || 3);
      const shape = pictureShape(ratio);
      node.classList.remove(...SHAPE_CLASSES);
      node.classList.add(shape.name);
      if (node.classList.contains('is-vector')) {
        // An SVG can have no size of its own, so it is fitted to the card by hand
        const height = Math.min(shape.box[0] / ratio, shape.box[1]);
        img.style.width = `${Math.round(height * ratio)}px`;
        img.style.height = `${Math.round(height)}px`;
      }
      if (scale > 1) {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(sharpenImages, SETTLE_MS);
      }
      addMissingPreview(node._item || item, img, isVector);
    },
    { once: true },
  );
  img.addEventListener(
    'error',
    () => {
      img.remove();
      node.classList.remove('kind-image', 'is-vector', ...SHAPE_CLASSES);
      node.classList.add('kind-file', 'img-failed');
      buildFolder(node, item.name || 'file', item.mime, formatBytes(item.size));
    },
    { once: true },
  );
  img.src = `${API}/items/${item.id}/${item.preview ? 'preview' : 'blob'}`;
  node.appendChild(img);
}

// If the tab was closed before the preview went up, the uploader's browser makes it next time
function addMissingPreview(item, img, isVector) {
  if (item.preview || !item.mine || !wantsPreview(item.size, item.mime)) return;
  previewFromImage(img, isVector)
    .then((blob) => blob && uploadPreview(item.id, blob))
    .catch(() => {});
}

function fillCode(box, text, maxLines, links) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const shown = lines.slice(0, maxLines);
  box.replaceChildren();
  box.style.setProperty('--gutter', `${String(shown.length).length + 1}ch`);
  shown.forEach((line, index) => {
    const row = createElement('div', 'code-line');
    const content = createElement('span', 'lc');
    let cut = line.length > VIEW_LINE_CHARS ? VIEW_LINE_CHARS : 0;
    // Never cut an emoji in half
    if (cut && /[\ud800-\udbff]/.test(line[cut - 1])) cut -= 1;
    const part = cut ? line.slice(0, cut) : line;
    if (links) fillWithLinks(content, part || ' ');
    else content.textContent = part || ' ';
    if (cut) {
      content.append(
        createElement(
          'span',
          'code-cut',
          ` \u2026 ${(line.length - cut).toLocaleString()} more characters`,
        ),
      );
    }
    row.append(createElement('span', 'ln', String(index + 1)), content);
    box.appendChild(row);
  });
  return lines.length;
}

const textCache = new Map();

// With a limit, only that much of the file is read, cut back to the last whole line
function fetchText(item, limit = Infinity) {
  const partial = item.size > limit;
  const key = partial ? `${item.id}:${limit}` : item.id;
  if (!textCache.has(key)) {
    const init = partial ? { headers: { Range: `bytes=0-${limit - 1}` } } : undefined;
    const request = fetch(`${API}/items/${item.id}/blob`, init).then(async (response) => {
      if (!response.ok) throw new Error(`Fetch failed (${response.status})`);
      let text = await response.text();
      if (partial) {
        if (response.status === 200) text = text.slice(0, limit);
        const cut = text.lastIndexOf('\n');
        if (cut > 0) text = text.slice(0, cut);
      }
      const total = Number(response.headers.get('X-Line-Count'));
      return { text, partial, total: Number.isInteger(total) && total > 0 ? total : null };
    });
    if (!partial && item.size > TEXT_OPEN_MAX_BYTES) return request;
    request.catch(() => textCache.delete(key));
    textCache.set(key, request);
  }
  return textCache.get(key);
}

function itemKind(node) {
  if (node.classList.contains('kind-text')) return 'text';
  if (node.classList.contains('kind-image')) return 'image';
  if (node.classList.contains('kind-textfile')) return 'textfile';
  return 'file';
}

const twoDigits = (number) => String(number).padStart(2, '0');

function formatAddedTime(timestamp) {
  const date = new Date(timestamp);
  const time = `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return time;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  const isThisYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: isThisYear ? undefined : 'numeric',
  });
  return `${day} ${time}`;
}

const timeInSentence = (timestamp) => formatAddedTime(timestamp).replace('Yesterday', 'yesterday');
const addedAt = (timestamp) => `added ${timeInSentence(timestamp)}`;
const editedAt = (timestamp) => `edited ${timeInSentence(timestamp)}`;

const noteTimes = (item) =>
  item.editedAt
    ? `${addedAt(item.createdAt)} · ${editedAt(item.editedAt)}`
    : addedAt(item.createdAt);

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const DRAG_OUT_KEY = IS_MAC ? '⌥' : 'Alt';
const PASTE_KEY = IS_MAC ? '⌘V' : 'Ctrl+V';

function updateMeta(node, item) {
  const isNote = item.kind === 'text';
  const meta = node.querySelector('.item-meta');
  if (meta && isNote) {
    meta.textContent = item.editedAt ? editedAt(item.editedAt) : formatAddedTime(item.createdAt);
  }
  if (isTouchScreen()) return;
  node.title = isNote
    ? `Note · ${noteTimes(item)}\n${DRAG_OUT_KEY}-drag to drop this text into another app`
    : `${item.name || 'file'} · ${formatBytes(item.size)} · ${addedAt(item.createdAt)}\n${DRAG_OUT_KEY}-drag to save it to your computer`;
}

function refreshMeta() {
  for (const node of nodes.values()) if (node._item) updateMeta(node, node._item);
}

const EDGE_ZONE_PX = 56;
const EDGE_MAX_SPEED = 20;

// How fast to move the board when something is dragged near the edge of the screen
function edgeVelocity(x, y) {
  const speedAlong = (position, viewSize) => {
    const speed = (distance) =>
      EDGE_MAX_SPEED * clamp((EDGE_ZONE_PX - distance) / EDGE_ZONE_PX, 0, 1);
    if (position < EDGE_ZONE_PX) return speed(position);
    if (position > viewSize - EDGE_ZONE_PX) return -speed(viewSize - position);
    return 0;
  };
  return { x: speedAlong(x, window.innerWidth), y: speedAlong(y, window.innerHeight) };
}

function edgePan(x, y, factor = 1) {
  const velocity = edgeVelocity(x, y);
  if (!velocity.x && !velocity.y) return false;
  const before = { x: panX, y: panY };
  setPan(panX + velocity.x * factor, panY + velocity.y * factor);
  return panX !== before.x || panY !== before.y;
}

function enableDragOut(node) {
  node.addEventListener('dragstart', (event) => {
    const item = node._item;
    if (!item || !node.draggable) {
      event.preventDefault();
      return;
    }
    const dataTransfer = event.dataTransfer;
    dataTransfer.effectAllowed = 'copy';
    dataTransfer.setData(OWN_ITEM_TYPE, item.id);
    if (item.kind === 'text') {
      dataTransfer.setData('text/plain', item.content || '');
    } else {
      const url = new URL(`${API}/items/${item.id}/blob?download=1`, location.origin).href;
      const name = (item.name || 'file').replace(/[:\n\r]/g, '_');
      dataTransfer.setData(
        'DownloadURL',
        `${item.mime || 'application/octet-stream'}:${name}:${url}`,
      );
      dataTransfer.setData('text/uri-list', url);
      dataTransfer.setData('text/plain', url);
    }
    node.classList.add('dragging-out');
  });
  node.addEventListener('dragend', () => {
    node.draggable = false;
    node.classList.remove('dragging-out');
  });
}

// Follows one finger or mouse button until it is let go. Returns a function that stops early
function trackPointer(pointerId, { move, end }) {
  const onMove = (event) => {
    if (event.pointerId === pointerId && move) move(event);
  };
  const onEnd = (event) => {
    if (event.pointerId !== pointerId) return;
    stop();
    if (end) end(event);
  };
  function stop() {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onEnd, true);
    window.removeEventListener('pointercancel', onEnd, true);
  }
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onEnd, true);
  return stop;
}

const distanceBetween = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

// Text selected in someone else's note stays inside that note
function keepSelectionIn(node) {
  board.classList.add('selecting');
  node.classList.add('select-here');
  const end = () => {
    board.classList.remove('selecting');
    node.classList.remove('select-here');
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function onTap(down, run) {
  const startedAt = Date.now();
  trackPointer(down.pointerId, {
    end: (event) => {
      if (event.type !== 'pointerup' || pinchStart || lastPinchAt > startedAt) return;
      if (Date.now() - startedAt > TAP_MAX_MS) return;
      if (distanceBetween(event, down) <= DRAG_THRESHOLD_PX * 2) run();
    },
  });
}

function holdToDrag(down, begin) {
  const timer = setTimeout(() => {
    stopTracking();
    begin();
  }, HOLD_DRAG_MS);
  const stopTracking = trackPointer(down.pointerId, {
    move: (event) => {
      if (distanceBetween(event, down) <= DRAG_THRESHOLD_PX * 2) return;
      clearTimeout(timer);
      stopTracking();
    },
    end: () => clearTimeout(timer),
  });
}

function enableDrag(node) {
  enableDragOut(node);
  node.addEventListener('pointerdown', (down) => {
    if (down.button !== 0 || down.ctrlKey) return;

    if (down.altKey && down.pointerType === 'mouse' && node._item) {
      node.draggable = true;
      return;
    }
    node.draggable = false;
    if (down.target.closest('button, a, textarea')) return;

    const pre = down.target.closest('pre');
    const hasMoreText = pre && pre.scrollHeight > pre.clientHeight;
    if (hasMoreText && down.pointerType === 'touch') {
      // A swipe scrolls a long note, so here a drag needs a short hold first
      let held = false;
      if (canMove(node._item)) {
        holdToDrag(down, () => {
          held = true;
          beginDrag(node, down, { held: true });
        });
      }
      onTap(down, () => {
        if (!held) openItemMenu(node, down.clientX, down.clientY, { fromTouch: true });
      });
      return;
    }
    if (hasMoreText && !canMove(node._item)) {
      keepSelectionIn(node);
      return;
    }
    beginDrag(node, down);
  });
}

function beginDrag(node, down, { held = false } = {}) {
  const item = node._item;
  if (!item) return;
  if (editor) commitEditor();

  down.preventDefault();
  if (selectedId && selectedId !== item.id) deselectItem();
  const startedAt = Date.now();
  const isPinching = () => pinchStart || lastPinchAt > startedAt;
  const isLocked = !canMove(item);
  const cardRect = node.getBoundingClientRect();
  const grip = { x: down.clientX - cardRect.left, y: down.clientY - cardRect.top };
  let hasMoved = false;
  let pointer = null;
  let edgeFrame = 0;
  let pos = { x: item.x, y: item.y };

  try {
    node.setPointerCapture(down.pointerId);
  } catch {
    // The finger is already up. The listeners on window still see the end of the drag
  }
  const blockScroll = (event) => event.cancelable && event.preventDefault();
  if (held) {
    node.classList.add('held');
    node.addEventListener('touchmove', blockScroll, { passive: false });
    if (navigator.vibrate) navigator.vibrate(10);
  }

  // The card moves by transform and only gets its new left and top at the end. Moving it by
  // left and top leaves bits of its shadow behind in Safari on an iPad
  const follow = () => {
    const boardRect = board.getBoundingClientRect();
    pos = clampToBoard(
      ((pointer.x - grip.x - boardRect.left) / boardRect.width) * 100,
      ((pointer.y - grip.y - boardRect.top) / boardRect.height) * 100,
      node.offsetWidth,
      node.offsetHeight,
    );
    const offsetX = ((pos.x - item.x) / 100) * BOARD_WIDTH;
    const offsetY = ((pos.y - item.y) / 100) * BOARD_HEIGHT;
    node.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
  };

  const panAtEdge = () => {
    edgeFrame = 0;
    if (!hasMoved || !pointer) return;
    if (edgePan(pointer.x, pointer.y)) follow();
    const velocity = edgeVelocity(pointer.x, pointer.y);
    if (velocity.x || velocity.y) edgeFrame = requestAnimationFrame(panAtEdge);
  };

  const onMove = (event) => {
    if (isPinching()) return;
    if (!hasMoved && distanceBetween(event, down) < DRAG_THRESHOLD_PX) return;
    hasMoved = true;
    if (isLocked) return;
    if (!draggingId) {
      draggingId = item.id;
      node.classList.add('dragging');
      node.style.zIndex = '4000';
    }
    pointer = { x: event.clientX, y: event.clientY };
    follow();
    if (!edgeFrame) edgeFrame = requestAnimationFrame(panAtEdge);
  };

  const letGo = () => {
    node.classList.remove('dragging');
    node.style.transform = '';
    draggingId = null;
  };

  const finish = (event) => {
    if (event.pointerId !== down.pointerId) return;
    stopTracking();
    node.removeEventListener('lostpointercapture', finish);
    if (node.hasPointerCapture(down.pointerId)) node.releasePointerCapture(down.pointerId);
    cancelAnimationFrame(edgeFrame);
    node.classList.remove('held');
    node.removeEventListener('touchmove', blockScroll);

    if (isLocked && hasMoved) return;
    if (lastPinchAt > startedAt) {
      if (!hasMoved) return;
      letGo();
      place(node, item.x, item.y);
      render();
    } else if (hasMoved) {
      dropCard(node, item, pos, letGo);
    } else if (!held) {
      if (down.pointerType !== 'touch') selectItem(item.id);
      else if (Date.now() - startedAt <= TAP_MAX_MS) {
        openItemMenu(node, down.clientX, down.clientY, { fromTouch: true });
      }
    }
  };

  const stopTracking = trackPointer(down.pointerId, { move: onMove, end: finish });
  node.addEventListener('lostpointercapture', finish);
}

function dropCard(node, item, pos, letGo) {
  const spot = nearestClearSpot(node, pos);
  letGo();
  item.x = Math.round(spot.x * 100) / 100;
  item.y = Math.round(spot.y * 100) / 100;
  if (spot !== pos) {
    // Start the slide from where the card was let go
    place(node, pos.x, pos.y);
    void node.offsetWidth;
    node.classList.add('settling');
    setTimeout(() => node.classList.remove('settling'), 200);
  }
  savePosition(item);
  render();
}

async function savePosition(item) {
  try {
    await patchItem(item.id, { x: item.x, y: item.y });
    lastChangeAt = Date.now();
    etag = null;
  } catch (err) {
    reportError(err.message || 'Couldn\u2019t move this item.', err);
    fetchItems({ force: true });
  }
}

// Opens a new note at a place on the board, or an existing one when item is given
function openEditor(wantedX, wantedY, { centre = false, item = null } = {}) {
  if (editor) commitEditor();
  deselectItem();
  const { x, y } = item
    ? { x: wantedX, y: wantedY }
    : findFreeSpot(wantedX, wantedY, NOTE_SIZE, NOTE_SIZE);
  editorOpenedAt = Date.now();

  const card = createElement('div', 'item kind-text editing');
  place(card, x, y);
  card.style.zIndex = '4500';
  const textarea = createNoteInput(item);
  const verb = item ? 'save' : 'post';
  const hint = isTouchScreen() ? `Tap away to ${verb}` : `Esc to ${item ? 'cancel' : 'discard'}`;
  card.append(textarea, createElement('div', 'editor-hint', hint), createEditorButtons(card, item));
  card.addEventListener('pointerdown', (event) => event.stopPropagation());
  card.addEventListener('dblclick', (event) => event.stopPropagation());
  board.appendChild(card);

  editor = { card, textarea, x, y, item };
  if (item) render();
  ui.empty.hidden = true;
  bringEditorIntoView({ centre });

  const focusAtEnd = () => {
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };
  focusAtEnd();
  // Once more after the browser has drawn it, or the cursor can be missing
  requestAnimationFrame(() => {
    if (editor && editor.textarea === textarea) focusAtEnd();
  });
}

function createNoteInput(item) {
  const textarea = document.createElement('textarea');
  textarea.placeholder = 'Type or paste…';
  textarea.rows = 3;
  textarea.spellcheck = false;
  if (item) {
    textarea.value = item.content || '';
    textarea.maxLength = NOTE_CHAR_LIMIT;
  }
  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditor();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commitEditor();
    }
  });
  textarea.addEventListener('blur', () => {
    const isStillOpen = () => editor && editor.textarea === textarea;
    // The click that opened the note can take the focus away again
    if (Date.now() - editorOpenedAt < EDITOR_GRACE_MS) {
      setTimeout(() => isStillOpen() && textarea.focus({ preventScroll: true }), 0);
      return;
    }
    setTimeout(() => isStillOpen() && commitEditor(), 120);
  });
  return textarea;
}

function createEditorButtons(card, item) {
  const createButton = (className, label, title, run) => {
    const button = createElement('button', className, label);
    button.type = 'button';
    button.title = title;
    // On press, not click: by the time a click arrives the note has lost focus and closed
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      run();
    });
    return button;
  };
  const discard = item
    ? createButton('tool', 'Cancel', 'Keep the note as it was', cancelEditor)
    : createButton('tool', 'Discard', 'Discard this note', cancelEditor);
  const post = item
    ? createButton('tool primary', 'Save', 'Save changes (Cmd/Ctrl+Enter)', commitEditor)
    : createButton('tool primary', 'Post', 'Post this note (Cmd/Ctrl+Enter)', commitEditor);
  // The keyboard only sends a click
  post.addEventListener('click', () => {
    if (editor && editor.card === card) commitEditor();
  });
  const tools = createElement('div', 'item-tools');
  tools.append(discard, post);
  return tools;
}

// Zooms in if the note is too small to type in. editor.view remembers the way back
function bringEditorIntoView({ centre }) {
  const { card, x, y } = editor;
  if (isTouchScreen()) {
    editor.view = { scale, panX, panY };
    zoomToEditor(x, y);
    return;
  }
  if (scale < EDIT_ZOOM_BELOW) {
    editor.view = { scale, panX, panY };
    scale = 1;
    centreOn(x, y, NOTE_SIZE, NOTE_SIZE);
    updateZoomLabel();
    return;
  }
  const rect = card.getBoundingClientRect();
  const isCutOff =
    rect.left < 0 ||
    rect.top < 0 ||
    rect.right > window.innerWidth ||
    rect.bottom > window.innerHeight;
  if (centre || isCutOff) centreOn(x, y, NOTE_SIZE, NOTE_SIZE);
}

function editNote(item) {
  const current = items.find((candidate) => candidate.id === item.id);
  if (!current || current.kind !== 'text') return;
  openEditor(current.x, current.y, { item: current });
}

async function saveNote(item, text) {
  if (contentCheck && contentCheck.explicitLink(text)) {
    toast(EXPLICIT_LINK_MESSAGE, 'error');
    render();
    return;
  }
  const before = { content: item.content, size: item.size, editedAt: item.editedAt };
  item.content = text;
  item.editedAt = Date.now();
  render();
  try {
    const { content, size, editedAt } = await patchItem(item.id, { text });
    Object.assign(item, { content, size, editedAt });
    applyLocalChange();
  } catch (err) {
    Object.assign(item, before);
    render();
    reportError(err.message || 'Couldn\u2019t save this note.', err);
    fetchItems({ force: true });
  }
}

function cancelEditor() {
  if (!editor) return;
  const { card, view } = editor;
  editor = null;
  card.remove();
  restoreView(view);
  render();
}

function commitEditor() {
  if (!editor) return;
  const { card, textarea, x, y, view, item } = editor;
  const text = textarea.value.replace(/\s+$/, '');
  card.remove();
  editor = null;
  restoreView(view);
  if (!text.trim() || (item && text === item.content)) render();
  else if (item) saveNote(item, text);
  else addText(text, { x, y });
}

// Builds text and links as page elements, never as HTML, so a note can't run code on the page
function fillWithLinks(container, text) {
  container.textContent = '';
  const check = window.ExplicitCheck;
  let position = 0;
  for (const link of check ? check.findLinks(text) : []) {
    if (contentCheck && check.explicitLink(link.text)) continue;
    if (link.start > position) container.append(text.slice(position, link.start));
    const anchor = createElement('a', null, link.text);
    anchor.href = link.href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer nofollow';
    anchor.draggable = false;
    anchor.addEventListener('dblclick', (event) => event.stopPropagation());
    container.appendChild(anchor);
    position = link.end;
  }
  if (position < text.length) container.append(text.slice(position));
}

const EXPLICIT_LINK_MESSAGE = 'This link can\u2019t be added. Try another one.';
const LINK_STRIP_MIN_CHARS = 100;

async function addText(typedText, pos) {
  let text = typedText;
  if (contentCheck && contentCheck.explicitLink(text)) {
    toast(EXPLICIT_LINK_MESSAGE, 'error');
    // A short note is mostly the link, so it is refused. A long one only loses the link
    if (text.length <= LINK_STRIP_MIN_CHARS) return;
    text = contentCheck.withoutExplicitLinks(text).text;
    if (!text) return;
  }
  if (text.length > NOTE_CHAR_LIMIT) {
    const type = guessTextType(text);
    toast(
      `Over ${NOTE_CHAR_LIMIT.toLocaleString()} characters, so it was saved as a .${type.ext} file.`,
    );
    uploadFiles([new File([text], longTextName(type.ext), { type: type.mime })], pos);
    return;
  }
  try {
    const response = await fetch(`${API}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...OWNER_HEADERS },
      body: JSON.stringify({ text, x: pos.x, y: pos.y }),
    });
    if (!response.ok) throw new Error(await readError(response));
    const { item } = await response.json();
    applyLocalChange({ added: item });
  } catch (err) {
    reportError(err.message || 'Couldn\u2019t add this note.', err);
  }
}

function longTextName(ext) {
  const now = new Date();
  const day = [now.getFullYear(), twoDigits(now.getMonth() + 1), twoDigits(now.getDate())].join(
    '-',
  );
  return `text-${day}-${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}.${ext}`;
}

function isJson(text) {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

// Several rows with the same number of commas, short values and few full sentences
function looksLikeCsv(text) {
  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, 20);
  if (lines.length < 3) return false;
  const values = lines.map((line) => line.split(','));
  const columns = values[0].length;
  if (columns < 2 || values.some((row) => row.length !== columns)) return false;
  const lengths = values.flat().map((value) => value.trim().length);
  const averageLength = lengths.reduce((total, length) => total + length, 0) / lengths.length;
  const sentences = lines.filter((line) => /[.!?]\s*$/.test(line)).length;
  return averageLength <= 25 && sentences < lines.length * 0.3;
}

// Guesses what a long piece of pasted text is, so code keeps its file type
function guessTextType(text) {
  const count = (pattern) => (text.match(pattern) || []).length;
  const htmlTags =
    /<\/?(html|head|body|div|span|p|a|ul|li|section|script|style|link|meta|h[1-6])\b[^>]*>/gi;
  const pythonLines = /^\s*(def |class \w+.*:\s*$|import \w|from [\w.]+ import |if __name__ ==)/gm;
  const scriptWords =
    /\b(function|const|let|var|return|import|export|async|await)\b|=>|document\.|console\./g;
  const cssRules = /^[^{}\n;]+\{[^{}]*:[^{}]*\}/gm;
  const cssLines = /^\s*[\w-]+\s*:\s*[^;{}]+;\s*$/gm;
  const markdownLines = /^(#{1,6} |[-*+] |\d+\. |> |```)/gm;

  if (/^\s*(<!doctype html|<html[\s>])/i.test(text) || count(htmlTags) >= 6) {
    return { ext: 'html', mime: 'text/html' };
  }
  if (/^\s*<\?xml\b/.test(text)) return { ext: 'xml', mime: 'application/xml' };
  if (isJson(text)) return { ext: 'json', mime: 'application/json' };
  if (count(pythonLines) >= 3) return { ext: 'py', mime: 'text/x-python' };
  if (count(scriptWords) >= 6 && count(/[;{}]\s*$/gm) >= 5) {
    return { ext: 'js', mime: 'text/javascript' };
  }
  if (count(cssRules) + count(cssLines) >= 6) return { ext: 'css', mime: 'text/css' };
  if (count(markdownLines) >= 4) return { ext: 'md', mime: 'text/markdown' };
  if (looksLikeCsv(text)) return { ext: 'csv', mime: 'text/csv' };
  return { ext: 'txt', mime: 'text/plain' };
}

const MAX_UPLOAD_BYTES = Math.round(SETTINGS.maxFileMB * MEGABYTE);
const MAX_UPLOAD_TEXT = formatBytes(MAX_UPLOAD_BYTES);

function uploadFiles(fileList, pos) {
  const files = Array.from(fileList || []);
  if (files.length) {
    wakeFromIdle();
    armIdleTimer();
  }
  const reserved = [];
  for (const file of files) {
    if (!file.size) {
      reportError(`"${file.name || 'File'}" is empty or is a folder.`);
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      reportError(`"${file.name}" is too big. The limit is ${MAX_UPLOAD_TEXT}.`);
      continue;
    }
    const isImage = isImageLike(file.name, file.type);
    const spot = findFreeSpot(
      pos.x,
      pos.y,
      isImage ? PICTURE_WIDTH : FOLDER_WIDTH,
      isImage ? PICTURE_HEIGHT : FOLDER_HEIGHT,
      reserved,
    );
    reserved.push(spot.rect);
    uploadFile(file, spot);
  }
}

// Dropped folders become one zip, made here in the browser
const ZIP_MAX_FILES = 5000;
const ZIP_MAX_INPUT_BYTES = 1024 * 1024 * 1024;
const ZIP_SKIP = /^(\.ds_store|thumbs\.db|desktop\.ini|__macosx)$/i;
// Already compressed, so squeezing them again only costs time
const ZIP_STORED =
  /\.(zip|gz|tgz|7z|rar|bz2|xz|jpe?g|png|gif|webp|avif|heic|mp4|mov|m4v|webm|mp3|m4a|aac|ogg|woff2?|pdf)$/i;
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let byte = 0; byte < 256; byte++) {
    let crc = byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    table[byte] = crc >>> 0;
  }
  return table;
})();

function droppedFolders(dataTransfer) {
  const folders = [];
  const files = [];
  for (const item of Array.from((dataTransfer && dataTransfer.items) || [])) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
    if (entry && entry.isDirectory) folders.push(entry);
    else {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return { folders, files };
}

async function readFolder(root) {
  const found = [];
  let bytes = 0;
  const readBatch = (reader) =>
    new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  const fileOf = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));
  const walk = async (folder) => {
    const reader = folder.createReader();
    // The browser hands over a folder in batches, and an empty batch means the end
    for (let batch = await readBatch(reader); batch.length; batch = await readBatch(reader)) {
      for (const entry of batch) {
        if (ZIP_SKIP.test(entry.name)) continue;
        if (entry.isDirectory) {
          await walk(entry);
          continue;
        }
        const file = await fileOf(entry);
        bytes += file.size;
        found.push({ path: entry.fullPath.replace(/^\/+/, ''), file });
        if (found.length > ZIP_MAX_FILES) throw new Error('too-many');
        if (bytes > ZIP_MAX_INPUT_BYTES) throw new Error('too-big');
      }
    }
  };
  await walk(root);
  return found;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

// Writes the fields of a zip record one after another. Each field is [size in bytes, value]
function zipRecord(fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((total, [size]) => total + size, 0)));
  let offset = 0;
  for (const [size, value] of fields) {
    if (size === 4) view.setUint32(offset, value, true);
    else view.setUint16(offset, value, true);
    offset += size;
  }
  return view;
}

// The zip format is described in https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
async function makeZip(entries) {
  const VERSION = 20;
  const UTF8_NAMES = 0x0800;
  const STORED = 0;
  const DEFLATED = 8;
  const encoder = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;

  for (const { path, file } of entries) {
    const name = encoder.encode(path);
    const data = new Uint8Array(await file.arrayBuffer());
    let method = STORED;
    let body = data;
    if (data.length > 64 && !ZIP_STORED.test(path)) {
      const packed = await deflateRaw(data);
      if (packed && packed.length < data.length) {
        method = DEFLATED;
        body = packed;
      }
    }
    // The same details go in front of the file and in the directory at the end
    const details = [
      [2, VERSION],
      [2, UTF8_NAMES],
      [2, method],
      [2, time],
      [2, date],
      [4, crc32(data)],
      [4, body.length],
      [4, data.length],
      [2, name.length],
      [2, 0], // extra field length
    ];
    const header = zipRecord([[4, 0x04034b50], ...details]);
    parts.push(header, name, body);
    directory.push(
      zipRecord([
        [4, 0x02014b50],
        [2, VERSION],
        ...details,
        [2, 0], // comment length
        [2, 0], // disk number
        [2, 0], // internal attributes
        [4, 0], // external attributes
        [4, offset],
      ]),
      name,
    );
    offset += header.byteLength + name.length + body.length;
  }

  const directorySize = directory.reduce((total, part) => total + part.byteLength, 0);
  const end = zipRecord([
    [4, 0x06054b50],
    [2, 0], // this disk
    [2, 0], // disk with the directory
    [2, entries.length],
    [2, entries.length],
    [4, directorySize],
    [4, offset],
    [2, 0], // comment length
  ]);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}

// Copyright (c) 2026 madebyazan. MIT licence.

// A stand-in card with a progress bar, shown until the real item is on the board
function addPendingCard({ className, pos, name, mime, status }) {
  const card = createElement('div', `item kind-file uploading ${className}`.trim());
  place(card, pos.x, pos.y);
  card.style.zIndex = '3000';
  const { front, sizeEl } = buildFolder(card, name, mime, status);
  const { bar, fill } = progressBar();
  front.append(bar);
  board.appendChild(card);
  ui.empty.hidden = true;
  return { card, sizeEl, fill };
}

async function zipAndUpload(folder, pos) {
  wakeFromIdle();
  armIdleTimer();
  const name = `${folder.name || 'folder'}.zip`;
  const spot = findFreeSpot(pos.x, pos.y, FOLDER_WIDTH, FOLDER_HEIGHT);
  const { card } = addPendingCard({
    className: 'waiting zipping',
    pos: spot,
    name,
    mime: 'application/zip',
    status: 'zipping\u2026',
  });
  keepScreenOn();
  try {
    const entries = await readFolder(folder);
    if (!entries.length) {
      reportError(`"${folder.name}" is an empty folder.`);
      return;
    }
    const zip = await makeZip(entries);
    if (zip.size > MAX_UPLOAD_BYTES) {
      reportError(`"${name}" is too big once zipped. The limit is ${MAX_UPLOAD_TEXT}.`);
      return;
    }
    card.remove();
    uploadFiles([new File([zip], name, { type: 'application/zip' })], spot);
  } catch (err) {
    const reason = err && err.message;
    if (reason === 'too-many') {
      reportError(`"${folder.name}" has too many files. Zip it yourself and upload the zip.`);
    } else if (reason === 'too-big') {
      reportError(`"${folder.name}" is too big. The limit is ${MAX_UPLOAD_TEXT}.`);
    } else {
      reportError(`Couldn\u2019t read "${folder.name}". Zip it yourself and upload the zip.`, err);
    }
  } finally {
    card.remove();
    render();
  }
}

const FILE_WAIT_MAX_MS = 180_000;
const MENU_TARGET_MAX_MS = 120_000;

// "Add file" in the board menu puts the file where the menu was opened, not mid-screen
function uploadTarget(width, height) {
  const isRecent = menuUploadTarget && Date.now() - menuUploadTarget.at < MENU_TARGET_MAX_MS;
  return isRecent ? menuUploadTarget : viewCentreFor(width, height);
}

// A phone can take a while to hand over a photo, for example when it is still in the cloud
function showWaitingCard() {
  hideWaitingCard();
  const pos = uploadTarget(FOLDER_WIDTH, FOLDER_HEIGHT);
  const { card } = addPendingCard({
    className: 'waiting empty',
    pos: findFreeSpot(pos.x, pos.y, FOLDER_WIDTH, FOLDER_HEIGHT),
    name: 'Getting your file\u2026',
    mime: '',
    status: 'from your device',
  });
  card.querySelector('.ext').textContent = '\u2026';
  waitingCard = card;
  waitingTimer = setTimeout(hideWaitingCard, FILE_WAIT_MAX_MS);
}

function hideWaitingCard() {
  clearTimeout(waitingTimer);
  if (!waitingCard) return;
  waitingCard.remove();
  waitingCard = null;
  render();
}

const MAX_PARALLEL_UPLOADS = 3;
let uploadsRunning = 0;
const uploadQueue = [];

function queueUpload(task) {
  uploadQueue.push(task);
  startNextUploads();
}

function startNextUploads() {
  while (uploadsRunning < MAX_PARALLEL_UPLOADS && uploadQueue.length) {
    const task = uploadQueue.shift();
    uploadsRunning++;
    keepScreenOn();
    task()
      .catch((err) => console.error(err))
      .finally(() => {
        uploadsRunning--;
        startNextUploads();
        if (!uploadsRunning) letScreenSleep();
      });
  }
}

let screenLock = null;

// Phones pause an upload when the screen turns off
async function keepScreenOn() {
  if (screenLock || !navigator.wakeLock || document.hidden) return;
  try {
    screenLock = await navigator.wakeLock.request('screen');
    screenLock.addEventListener('release', () => (screenLock = null));
    if (!uploadsRunning) letScreenSleep();
  } catch {
    // Refused, for example in low power mode. The upload carries on without it
  }
}

function letScreenSleep() {
  if (screenLock) screenLock.release().catch(() => {});
  screenLock = null;
}

// Counted while reading, so a big log file never has to fit in memory as text
async function countLines(file) {
  const NEW_LINE = 10;
  let count = 0;
  let lastByte = NEW_LINE;
  const reader = file.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const byte of value) if (byte === NEW_LINE) count++;
    if (value.length) lastByte = value[value.length - 1];
  }
  return lastByte === NEW_LINE ? count : count + 1;
}

// An error whose message can be shown to the person as it is
class UploadRefused extends Error {}

const looksWrong = (thing) =>
  `Something in this ${thing} doesn\u2019t look right. Try another one.`;

function uploadFile(file, pos) {
  const name = file.name || guessPastedName(file);
  const mime = mimeFor(name, file.type);
  const { card, sizeEl, fill } = addPendingCard({
    className: '',
    pos,
    name,
    mime,
    status: 'waiting…',
  });
  const showProgress = (percent) => {
    fill.style.width = `${percent}%`;
    sizeEl.textContent = `${percent}% of ${formatBytes(file.size)}`;
  };

  queueUpload(async () => {
    sizeEl.textContent = 'uploading…';
    try {
      const checkedImage = await readUploadedImage(file, name, mime);
      const previewReady = previewForUpload(file, checkedImage).catch(() => null);
      await refuseBadUpload(file, name, mime, checkedImage);

      const headers = {
        'X-File-Name': encodeURIComponent(name),
        'X-Owner': owner,
        'X-File-Size': String(file.size),
        'X-Pos-X': String(pos.x),
        'X-Pos-Y': String(pos.y),
        'Content-Type': checkedImage.mime,
      };
      if (isTextLike(name, mime)) {
        const lines = await countLines(file).catch(() => null);
        if (lines !== null) headers['X-Line-Count'] = String(lines);
      }
      showProgress(0);
      const created = await sendFile(file, headers, showProgress);
      card.remove();
      if (!created) {
        fetchItems({ force: true });
        return;
      }
      applyLocalChange({ added: created });
      // The upload is done, so the next one in the queue doesn't wait for this preview
      previewReady.then((blob) => blob && uploadPreview(created.id, blob)).catch(() => {});
    } catch (err) {
      card.remove();
      render();
      if (err instanceof UploadRefused) reportError(err.message);
      else reportError('Couldn\u2019t upload this file. Try again.', err);
    }
  });
}

async function readUploadedImage(file, name, mime) {
  const isImage = isImageLike(name, mime);
  if (!isImage && mime !== 'application/octet-stream') return { ok: true, mime };
  return checkImage(file, mime, isImage);
}

async function previewForUpload(file, { ok, mime, img, url }) {
  try {
    if (!ok || !isImageLike('', mime) || !wantsPreview(file.size, mime)) return null;
    return await (img ? previewFromImage(img, mime === 'image/svg+xml') : makePreview(file, mime));
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

// Throws UploadRefused if the file is broken or has something explicit in it
async function refuseBadUpload(file, name, mime, checkedImage) {
  if (contentCheck && file.size <= TEXT_CHECK_MAX_BYTES) {
    // If one of these checks can't run, the file is let through
    const finds = (check) =>
      file
        .text()
        .then(check)
        .catch(() => false);
    if (isTextLike(name, mime) && (await finds(contentCheck.explicitLink))) {
      throw new UploadRefused(EXPLICIT_LINK_MESSAGE);
    }
    if (isHtmlFile(name, mime) && (await finds(hasExplicitPicture))) {
      throw new UploadRefused(looksWrong('file'));
    }
  }
  if (!checkedImage.ok) {
    throw new UploadRefused(
      `"${name}" is damaged or isn\u2019t really an image, so it wasn\u2019t uploaded.`,
    );
  }
  if (!contentCheck) return;
  const verdict = await contentCheck.check(file, { img: checkedImage.img });
  if (verdict.unreadable) {
    throw new UploadRefused(
      'This image format can’t be accepted in this browser. Save it as JPEG or PNG and try again.',
    );
  }
  if (!verdict.explicit) return;
  const isVideo = fileFamily(name, mime) === 'video';
  throw new UploadRefused(looksWrong(verdict.container ? 'file' : isVideo ? 'video' : 'image'));
}

// XMLHttpRequest because fetch can't report how much of an upload has been sent
function sendFile(file, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${API}/items/upload`);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      let answer = {};
      try {
        answer = JSON.parse(request.responseText) || {};
      } catch {
        // Not JSON, so only the status says how it went
      }
      if (request.status >= 200 && request.status < 300) {
        resolve(answer.item || null);
        return;
      }
      if (request.status === 401) lockBoard();
      reject(new UploadRefused(answer.error || `Upload failed (${request.status})`));
    };
    request.onerror = () =>
      reject(new UploadRefused('Couldn\u2019t upload this file. Check your connection.'));
    request.send(file);
  });
}

// Reads the clipboard from a menu or button. Returns null if this browser has no way to do it
async function readClipboard() {
  const { clipboard } = navigator;
  if (clipboard && clipboard.read) {
    const files = [];
    let text = '';
    for (const entry of await clipboard.read()) {
      const picture = await clipboardPicture(entry);
      if (picture) files.push(picture);
      else text += await clipboardEntryText(entry);
    }
    return { files, text };
  }
  if (clipboard && clipboard.readText) return { files: [], text: await clipboard.readText() };
  return null;
}

async function clipboardPicture(entry) {
  for (const type of entry.types.filter((name) => name.startsWith('image/'))) {
    const blob = await entry.getType(type).catch(() => null);
    if (blob) return new File([blob], guessPastedName({ type }), { type });
  }
  return null;
}

async function clipboardEntryText(entry) {
  for (const type of ['text/plain', 'text/uri-list', 'text/html']) {
    if (!entry.types.includes(type)) continue;
    const value = await entry
      .getType(type)
      .then((blob) => blob.text())
      .catch(() => null);
    if (value === null) continue;
    if (type === 'text/uri-list') return linksFromUriList(value);
    return type === 'text/html' ? textFromHtml(value) : value;
  }
  return '';
}

async function pasteFromClipboard(pos) {
  const isTouch = isTouchScreen();
  try {
    const pasted = await readClipboard();
    if (!pasted) {
      if (isTouch) openPasteBox(pos);
      else reportError(`This browser can\u2019t paste from a menu. Press ${PASTE_KEY} instead.`);
    } else if (addPasted(pasted, pos)) {
      return;
    } else if (isTouch) {
      openPasteBox(pos);
    } else {
      toast(
        appleTouchDevice()
          ? `${appleTouchDevice()} only shares text and pictures with websites. To share a file, use the File button.`
          : 'Nothing to paste. Copy some text or a picture first, or use the File button for files.',
      );
    }
  } catch (err) {
    const isRefused = err && err.name === 'NotAllowedError';
    if (isTouch && isRefused) {
      toast(`Tap Paste in the bubble your ${appleTouchDevice() || 'phone'} shows.`);
    } else if (isTouch) {
      console.warn('clipboard read failed, opening the paste box', err);
      openPasteBox(pos);
    } else {
      const problem = isRefused
        ? 'Your browser blocked the clipboard.'
        : 'Couldn\u2019t read the clipboard.';
      reportError(`${problem} Press ${PASTE_KEY} instead.`, err);
    }
  }
}

// Returns false if there was nothing to add
function addPasted({ files, text }, pos) {
  if (files.length) uploadFiles(files, pos);
  else if (text.trim()) addText(text, findFreeSpot(pos.x, pos.y, NOTE_SIZE, NOTE_SIZE));
  else return false;
  return true;
}

// Some browsers only fill in items, others only files
function filesFrom(dataTransfer) {
  const files = Array.from((dataTransfer && dataTransfer.files) || []);
  if (files.length || !dataTransfer) return files;
  return Array.from(dataTransfer.items || [])
    .filter((entry) => entry.kind === 'file')
    .map((entry) => entry.getAsFile())
    .filter(Boolean);
}

// For phones that don't let a page read the clipboard: a box to long-press and paste into
function openPasteBox(pos) {
  const box = createElement('div', 'paste-box');
  box.contentEditable = 'true';
  box.dataset.placeholder = 'Touch and hold here, then tap Paste.';
  box.setAttribute('role', 'textbox');
  box.setAttribute('aria-label', 'Paste here');
  box.addEventListener('beforeinput', (event) => {
    if (event.inputType !== 'insertFromPaste') event.preventDefault();
  });
  box.addEventListener('paste', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const files = filesFrom(event.clipboardData);
    const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
    closeViewer();
    if (!addPasted({ files, text }, pos)) {
      toast(`${appleTouchDevice() || 'This device'} didn\u2019t hand over anything to paste.`);
    }
  });
  showSheet('Paste', box, [{ label: 'Cancel', run: () => {} }], { size: 'small' });
  box.focus({ preventScroll: true });
}

// A link list from another app: one address per line, with comments after a #
function linksFromUriList(list) {
  return list
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#'))
    .join('\n');
}

// Keeps the line breaks of copied web text, and the addresses of links whose text hides them
function textFromHtml(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  page.querySelectorAll('br').forEach((lineBreak) => lineBreak.replaceWith('\n'));
  page
    .querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre')
    .forEach((block) => block.after('\n'));
  const words = (page.body.textContent || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const links = [...page.querySelectorAll('a[href]')]
    .map((anchor) => anchor.href)
    .filter((href) => /^https?:\/\//.test(href) && !words.includes(href));
  return [words, ...links].filter(Boolean).join('\n');
}

// An iPad calls itself a Mac, so the touch points give it away
function appleTouchDevice() {
  const userAgent = navigator.userAgent;
  if (/iPhone|iPod/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1)) {
    return 'iPad';
  }
  return '';
}

function guessPastedName(file) {
  const ext = ((file.type || '').split('/')[1] || 'bin').replace('jpeg', 'jpg');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `pasted-${stamp}.${ext}`;
}

// Reads the type from the first bytes, because a file's name can say anything
function sniffImage(head) {
  const tag = (start, end) => String.fromCharCode(...head.slice(start, end));
  if (head[0] === 0x89 && tag(1, 4) === 'PNG') return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (tag(0, 4) === 'GIF8') return 'image/gif';
  if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'image/webp';
  if (tag(0, 2) === 'BM') return 'image/bmp';
  if (tag(4, 8) === 'ftyp') {
    const brand = tag(8, 12);
    if (/^avi[fs]$/.test(brand)) return 'image/avif';
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return 'image/heic';
  }
  if ((tag(0, 2) === 'II' && head[2] === 0x2a) || (tag(0, 2) === 'MM' && head[3] === 0x2a)) {
    return 'image/tiff';
  }
  return null;
}

async function checkImage(file, mime, claimedImage) {
  let head;
  try {
    head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  } catch {
    return { ok: true, mime };
  }
  const sniffed = sniffImage(head);
  if (!sniffed && !claimedImage) return { ok: true, mime };
  const actual = sniffed || mime;
  if (!WEB_SAFE_IMAGE.test(actual)) return { ok: true, mime: actual };
  const url = URL.createObjectURL(file);
  try {
    return { ok: true, mime: actual, img: await loadImage(url), url };
  } catch (err) {
    URL.revokeObjectURL(url);
    return { ok: /timed out/.test(err.message), mime: actual };
  }
}

function loadImage(src, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('image decode timed out')), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('image decode failed'));
    };
    img.decoding = 'async';
    img.src = src;
  });
}

async function makePreview(blob, mime) {
  const url = URL.createObjectURL(blob);
  try {
    return await previewFromImage(await loadImage(url), mime === 'image/svg+xml');
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function previewFromImage(img, isVector) {
  const width = img.naturalWidth || 512;
  const height = img.naturalHeight || 512;

  // SVGs scale up cleanly, photos only ever get smaller
  const ratio = isVector
    ? PREVIEW_MAX_PX / Math.max(width, height)
    : Math.min(1, PREVIEW_MAX_PX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  let out = await encode('image/webp', 0.82);
  if (!out || out.type !== 'image/webp') out = await encode('image/png');
  // Too big as it is, so give up any see-through parts and save it as a JPEG on white
  if (out && out.size > PREVIEW_MAX_BYTES) {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    out = await encode('image/jpeg', 0.8);
  }
  return out && out.size <= PREVIEW_MAX_BYTES ? out : null;
}

async function uploadPreview(id, blob) {
  try {
    const response = await fetch(`${API}/items/${id}/preview`, {
      method: 'PUT',
      headers: { 'Content-Type': blob.type, 'X-File-Size': String(blob.size), ...OWNER_HEADERS },
      body: blob,
    });
    if (!response.ok) return;
    etag = null;
    fetchItems({ force: true });
  } catch {
    // The card shows the original picture until a preview is there
  }
}

// Icons from Tabler (https://tabler.io/icons), MIT licence
const ICONS = {
  copy: '<path d="M15 3v4a1 1 0 0 0 1 1h4"/><path d="M18 17h-7a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h4l5 5v7a2 2 0 0 1 -2 2"/><path d="M16 17v2a2 2 0 0 1 -2 2h-7a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h2"/>',
  download:
    '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2"/><path d="M7 11l5 5l5 -5"/><path d="M12 4l0 12"/>',
  trash:
    '<path d="M4 7l16 0"/><path d="M10 11l0 6"/><path d="M14 11l0 6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3"/>',
  note: '<path d="M13 20l7 -7"/><path d="M13 20v-6a1 1 0 0 1 1 -1h6v-7a2 2 0 0 0 -2 -2h-12a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7"/>',
  upload:
    '<path d="M15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3l6.5 -6.5a3 3 0 0 0 -6 -6l-6.5 6.5a4.5 4.5 0 0 0 9 9l6.5 -6.5"/>',
  paste:
    '<path d="M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2"/><path d="M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2"/><path d="M9 12h6"/><path d="M9 16h6"/>',
  open: '<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  alert:
    '<path d="M12 9v4"/><path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z"/><path d="M12 16h.01"/>',
  info: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 9h.01"/><path d="M11 12h1v4h1"/>',
  scissors:
    '<path d="M3 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M3 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M8.6 8.6l10.4 10.4"/><path d="M8.6 15.4l10.4 -10.4"/>',
  close: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
  pencil:
    '<path d="M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4"/><path d="M13.5 6.5l4 4"/>',
};
const iconSvg = (name) =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

function itemActions(item, node) {
  const kind = itemKind(node);
  const actions = [];
  const download = {
    id: 'download',
    label: 'Download',
    icon: 'download',
    run: () => downloadItem(item),
  };
  const copy = (label, run) => ({ id: 'copy', label, icon: 'copy', run });

  if (kind === 'image' || kind === 'textfile') {
    actions.push({ id: 'open', label: 'Open', icon: 'open', run: () => openViewer(node) });
  }
  if (kind === 'text') {
    const selected = selectionInside(node);
    const label = selected ? 'Copy selection' : 'Copy text';
    actions.push(copy(label, () => copyText(selected || item.content || '')));
    if (canMove(item)) {
      actions.push({ id: 'edit', label: 'Edit', icon: 'pencil', run: () => editNote(item) });
    }
  } else if (kind === 'image') {
    actions.push(
      copy('Copy image', () => copyImage(item)),
      download,
    );
  } else if (kind === 'textfile') {
    actions.push(
      copy('Copy text', () => copyWholeText(item)),
      download,
    );
  } else {
    actions.push(
      copy('Copy link', () => copyText(fileLink(item))),
      download,
    );
  }
  if (canDelete(item)) {
    actions.push(
      { sep: true },
      {
        id: 'delete',
        label: 'Delete',
        icon: 'trash',
        danger: true,
        run: () => deleteItem(item, node),
      },
    );
  }
  return actions;
}

function selectionInside(node) {
  const selection = window.getSelection();
  return selection && node.contains(selection.anchorNode) ? String(selection) : '';
}

function boardActions(clientX, clientY) {
  return [
    {
      id: 'note',
      label: 'Add note',
      icon: 'note',
      run: () => {
        const position = toPercent(clientX, clientY);
        openEditor(position.x, position.y);
      },
    },
    {
      id: 'upload',
      label: 'Add file',
      icon: 'upload',
      run: () => {
        menuUploadTarget = { ...toPercent(clientX, clientY), at: Date.now() };
        ui.fileInput.click();
      },
    },
    {
      id: 'paste',
      label: 'Paste item',
      icon: 'paste',
      run: () => pasteFromClipboard(toPercent(clientX, clientY)),
    },
  ];
}

function openMenu(actions, clientX, clientY, title, { fromTouch = false } = {}) {
  closeMenu();
  const { menu } = ui;
  const titleLines = title ? title.split('\n') : [];
  menu.append(...titleLines.map((line) => createElement('div', 'ctx-title', line)));
  for (const action of actions) {
    if (action.sep) {
      menu.appendChild(createElement('div', 'ctx-sep'));
      continue;
    }
    const button = createElement('button', `ctx-item${action.danger ? ' danger' : ''}`);
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.innerHTML = iconSvg(action.icon);
    button.append(action.label);
    button.addEventListener('click', () => {
      if (menuLocked) return;
      closeMenu();
      action.run();
    });
    menu.appendChild(button);
  }
  if (fromTouch) {
    // The tap that opened the menu also sends a click, which would press whatever is under it
    menuLocked = true;
    setTimeout(() => {
      menuLocked = false;
    }, 400);
  }
  menu.hidden = false;

  const MARGIN = 8;
  const { width, height } = menu.getBoundingClientRect();
  const fitsRight = clientX + width <= window.innerWidth - MARGIN;
  const fitsBelow = clientY + height <= window.innerHeight - MARGIN;
  menu.style.left = `${fitsRight ? clientX : Math.max(MARGIN, clientX - width)}px`;
  menu.style.top = `${fitsBelow ? clientY : Math.max(MARGIN, clientY - height)}px`;
  if (!fromTouch) {
    const first = menu.querySelector('.ctx-item');
    if (first) first.focus({ preventScroll: true });
  }
}

function closeMenu() {
  if (!ui.menu || ui.menu.hidden) return;
  ui.menu.hidden = true;
  ui.menu.replaceChildren();
}

function openItemMenu(node, clientX, clientY, options = {}) {
  const item = node._item;
  if (!item) return;
  markMenuHintSeen();
  selectItem(item.id, { toggle: false });
  const title =
    item.kind === 'text'
      ? `Note · ${noteTimes(item)}`
      : `${item.name || 'file'}\n${formatBytes(item.size)} · ${addedAt(item.createdAt)}`;
  openMenu(itemActions(item, node), clientX, clientY, title, options);
}

const MENU_HINT_KEY = 'sharing-board-menu-hint';
const markMenuHintSeen = () => writeStorage(MENU_HINT_KEY, '1');

function maybeShowMenuHint() {
  if (!isFirstTime(MENU_HINT_KEY)) return;
  toast(
    isTouchScreen()
      ? 'Tip: tap an item for its options.'
      : 'Tip: double-click an item to open it, right-click for more.',
  );
}

function fileLink(item) {
  if (BOARD_PATH === '/example') return `${location.origin}${API}/items/${item.id}/blob?download=1`;
  return `${location.origin}/f/${item.id}`;
}

function copyWholeText(item) {
  if (item.size > TEXT_OPEN_MAX_BYTES) toast(`Copying ${formatBytes(item.size)}…`);
  copyTextFrom(fetchText(item).then(({ text }) => text));
}

function downloadItem(item) {
  const link = document.createElement('a');
  link.href = `${API}/items/${item.id}/blob?download=1`;
  link.download = item.name || 'file';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function deleteItem(item, node) {
  node.style.transition = 'none';
  if (selectedId === item.id) deselectItem();
  node.style.opacity = '0.4';
  node.style.pointerEvents = 'none';
  try {
    const response = await fetch(`${API}/items/${item.id}`, {
      method: 'DELETE',
      headers: OWNER_HEADERS,
    });
    if (!response.ok && response.status !== 404) throw new Error(await readError(response));
    applyLocalChange({ removedId: item.id });
  } catch (err) {
    node.style.opacity = '';
    node.style.pointerEvents = '';
    node.style.transition = '';
    reportError(err.message || 'Couldn\u2019t delete this item.', err);
  }
}

async function copyImage(item) {
  const { clipboard } = navigator;
  if (!clipboard || typeof clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') {
    reportError('This browser can\u2019t copy images. Use Download instead.');
    return;
  }
  const isVector = item.mime === 'image/svg+xml';
  const canCopyOriginal =
    !isVector && typeof ClipboardItem.supports === 'function' && ClipboardItem.supports(item.mime);
  if (canCopyOriginal) {
    try {
      const original = fetchBlob(`${API}/items/${item.id}/blob`);
      await clipboard.write([new ClipboardItem({ [item.mime]: original })]);
      toast('Image copied', 'success');
      return;
    } catch (err) {
      console.warn('copying the original failed, trying PNG', err);
    }
  }
  try {
    const png = imageAsPng(item);
    try {
      // Safari only allows this right after a click, so it gets the promise and not the picture
      await clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch {
      await clipboard.write([new ClipboardItem({ 'image/png': await png })]);
    }
    toast('Image copied', 'success');
  } catch (err) {
    reportError('Couldn\u2019t copy this image. Use Download instead.', err);
  }
}

async function fetchBlob(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Fetch failed (${response.status})`);
  return response.blob();
}

async function imageAsPng(item) {
  try {
    const blob = await fetchBlob(`${API}/items/${item.id}/blob`);
    return item.mime === 'image/png'
      ? blob
      : await rasterToPng(blob, item.mime === 'image/svg+xml');
  } catch (err) {
    if (!item.preview) throw err;
    return rasterToPng(await fetchBlob(`${API}/items/${item.id}/preview`));
  }
}

async function rasterToPng(blob, isVector = false) {
  const VECTOR_MIN_SIDE = 1024;
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url, COPY_TIMEOUT_MS);
    const naturalWidth = img.naturalWidth || VECTOR_MIN_SIDE;
    const naturalHeight = img.naturalHeight || VECTOR_MIN_SIDE;
    const longest = Math.max(naturalWidth, naturalHeight);
    let ratio = 1;
    if (isVector && longest < VECTOR_MIN_SIDE) ratio = VECTOR_MIN_SIDE / longest;
    else if (longest > COPY_MAX_SIDE) ratio = COPY_MAX_SIDE / longest;

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(naturalWidth * ratio);
    canvas.height = Math.round(naturalHeight * ratio);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('canvas.toBlob returned null');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function copyTextFrom(textPromise) {
  if (navigator.clipboard && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': textPromise.then((text) => new Blob([text], { type: 'text/plain' })),
        }),
      ]);
      toast('Copied', 'success');
      return;
    } catch {
      // Older browsers refuse a promise here, so wait for the text and copy it the plain way
    }
  }
  try {
    await copyText(await textPromise);
  } catch (err) {
    reportError('Couldn\u2019t copy this text. Use Download instead.', err);
  }
}

// Only someone using the keyboard needs to see which button has the focus
let usingKeyboard = false;
window.addEventListener('keydown', () => (usingKeyboard = true), true);
window.addEventListener('pointerdown', () => (usingKeyboard = false), true);

// The second half of a double-click or tap would press a button in the window that just opened
const SHEET_LOCK_MS = 450;
let sheetReadyAt = 0;
let sheetReturnFocus = null;
const sheetLocked = () => Date.now() < sheetReadyAt;

function showSheet(title, body, actions, { size = '', info = '' } = {}) {
  closeMenu();
  const { viewer } = ui;
  viewer.querySelector('.viewer-title').textContent = title;
  viewer.querySelector('.viewer-body').replaceChildren(body);
  viewer.querySelector('.viewer-info').replaceChildren(info);
  viewer.querySelector('.viewer-sheet').className = `viewer-sheet${size ? ` is-${size}` : ''}`;
  const buttons = actions.map((action) => {
    const button = createElement('button', 'viewer-btn');
    button.type = 'button';
    if (action.icon) button.innerHTML = iconSvg(action.icon);
    button.append(action.label);
    button.addEventListener('click', () => {
      if (sheetLocked()) return;
      if (!action.keepOpen) closeViewer();
      action.run();
    });
    return button;
  });
  viewer.querySelector('.viewer-actions').replaceChildren(...buttons);
  sheetReturnFocus = document.activeElement;
  sheetReadyAt = Date.now() + SHEET_LOCK_MS;
  viewer.hidden = false;
  viewer.querySelector('.viewer-close').focus({ preventScroll: true, focusVisible: usingKeyboard });
}

function closeViewer() {
  if (ui.viewer.hidden) return;
  ui.viewer.hidden = true;
  ui.viewer.querySelector('.viewer-body').replaceChildren();
  if (sheetReturnFocus && sheetReturnFocus.focus) sheetReturnFocus.focus({ preventScroll: true });
}

// Shows a preview at the size the original will have, so the picture doesn't jump when it swaps
function fitSoftImage(img) {
  if (!img.classList.contains('is-soft') || !img.naturalWidth) return;
  const { naturalWidth, naturalHeight } = img;
  if (Math.max(naturalWidth, naturalHeight) < PREVIEW_MAX_PX) return;
  const maxWidth = img.parentElement ? img.parentElement.clientWidth : naturalWidth;
  const maxHeight = parseFloat(getComputedStyle(img).maxHeight) || naturalHeight;
  const ratio = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight);
  if (ratio > 1) img.style.width = `${Math.floor(naturalWidth * ratio)}px`;
}

function openViewer(node) {
  const item = node._item;
  const kind = itemKind(node);
  if (!item) return;
  if (kind === 'image') openPictureViewer(node, item);
  else if (kind === 'textfile') openPreviewPad(item);
}

function openPictureViewer(node, item) {
  const picture = document.createElement('img');
  picture.className = 'viewer-img';
  picture.alt = item.name || 'image';

  const fullUrl = `${API}/items/${item.id}/blob`;
  const shown = node.querySelector('img');
  const hasOnlyPreview = shown && shown.currentSrc && !shown.currentSrc.endsWith('/blob');
  if (hasOnlyPreview) {
    // The preview fills in until the original has loaded
    picture.classList.add('is-soft');
    picture.addEventListener('load', () => fitSoftImage(picture), { once: true });
    picture.src = shown.currentSrc;
    const full = new Image();
    full.src = fullUrl;
    full
      .decode()
      .then(() => {
        if (!picture.isConnected) return;
        picture.classList.remove('is-soft');
        picture.style.width = '';
        picture.src = full.src;
      })
      .catch(() => {});
  } else {
    picture.addEventListener('error', () => {
      const previewUrl = `${API}/items/${item.id}/preview`;
      if (item.preview && !picture.src.endsWith('/preview')) picture.src = previewUrl;
    });
    picture.src = fullUrl;
  }
  showSheet(
    item.name || 'file',
    picture,
    [
      { label: 'Copy image', icon: 'copy', keepOpen: true, run: () => copyImage(item) },
      { label: 'Download', icon: 'download', run: () => downloadItem(item) },
    ],
    { info: sizeAndTime(item) },
  );
}

const sizeAndTime = (item) =>
  createElement('span', '', `${formatBytes(item.size)} · ${addedAt(item.createdAt)}`);

// The built-in code view, used when PreviewPad can't be reached
function openCodeViewer(item) {
  const view = createElement('div', 'code-view');
  const lines = createElement('div', 'code-lines');
  const showMessage = (text) => lines.replaceChildren(createElement('p', 'code-note', text));
  const info = sizeAndTime(item);
  view.append(lines);
  showMessage('Loading…');

  const isWholeFile = item.size <= TEXT_OPEN_MAX_BYTES;
  fetchText(item, isWholeFile ? Infinity : VIEW_TEXT_BYTES)
    .then(({ text, partial, total }) => {
      const lineCount = fillCode(lines, text, VIEW_CODE_LINES, true);
      const allLines = partial ? total : lineCount;
      const countOf = (number) => `${number.toLocaleString()} ${number === 1 ? 'line' : 'lines'}`;
      const length = allLines ? countOf(allLines) : 'preview';
      info.textContent = `${formatBytes(item.size)} · ${length} · ${addedAt(item.createdAt)}`;
      if (!partial && lineCount <= VIEW_CODE_LINES) return;

      const shown = Math.min(lineCount, VIEW_CODE_LINES);
      const end = createElement('p', 'code-more');
      end.innerHTML = iconSvg('scissors');
      end.append(
        allLines
          ? `Preview ends here, first ${shown.toLocaleString()} of ${countOf(allLines)}`
          : `Preview ends here, first ${countOf(shown)} of ${formatBytes(item.size)}`,
      );
      lines.appendChild(end);
    })
    .catch(() => showMessage('Couldn\u2019t load this file. Use Download instead.'));

  showSheet(
    item.name || 'file',
    view,
    [
      { label: 'Copy', icon: 'copy', keepOpen: true, run: () => copyWholeText(item) },
      { label: 'Download', icon: 'download', run: () => downloadItem(item) },
    ],
    { size: 'code', info },
  );
}

function isHtmlFile(name, mime) {
  return /\.html?$/i.test(name || '') || /^text\/html\b/i.test(mime || '');
}

// What PreviewPad may do with a file. Big ones are sent in part and only shown as code
function previewPadOptions(item) {
  const isWhole = item.size <= PREVIEWPAD_MAX_BYTES;
  const isPage = isHtmlFile(item.name, item.mime);
  const isEditable = isPage || /\.(css|m?js|txt)$/i.test(item.name || '');
  return {
    partial: !isWhole,
    page: isWhole && isPage,
    open: item.size <= PREVIEWPAD_EDITOR_MAX_BYTES && isEditable,
  };
}

function createPreviewPadFrame(item) {
  const frame = document.createElement('iframe');
  frame.className = 'pad-frame';
  frame.setAttribute('aria-label', `${item.name || 'file'} in PreviewPad`);
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
  );
  frame.setAttribute('allow', '');
  frame.referrerPolicy = 'no-referrer';
  return frame;
}

// Opens a file in PreviewPad. The two pages talk by message, as described in
// https://previewpad.azan.uk/documentation?from=github
function openPreviewPad(item) {
  const { page, open, partial } = previewPadOptions(item);
  const fileText = fetchText(item, partial ? PREVIEWPAD_MAX_BYTES : Infinity);
  const body = createElement('div', 'pad-view');
  const note = createElement('p', 'code-note pad-note', 'Loading…');
  const frame = createPreviewPadFrame(item);
  body.append(frame, note);

  const showCodeInstead = () => {
    clearTimeout(waitTimer);
    window.removeEventListener('message', onMessage);
    if (!frame.isConnected) return;
    closeViewer();
    openCodeViewer(item);
    toast('Couldn\u2019t load PreviewPad, so here\u2019s the code instead.');
  };
  const waitTimer = setTimeout(showCodeInstead, PREVIEWPAD_WAIT_MS);

  const sendFileText = async () => {
    let text;
    let lines;
    try {
      ({ text, total: lines } = await fileText);
    } catch {
      body.classList.remove('is-ready');
      note.textContent = 'Couldn\u2019t load this file. Use Download instead.';
      return;
    }
    if (!frame.isConnected) return;
    const message = {
      type: 'previewpad:render',
      version: 1,
      name: item.name || '',
      html: text,
      size: item.size,
      mode: page ? 'page' : 'code',
      page,
      open,
      close: true,
      download: true,
    };
    if (partial) message.partial = true;
    if (partial && lines) message.lines = lines;
    frame.contentWindow.postMessage(message, PREVIEWPAD_ORIGIN);
  };

  const onMessage = (event) => {
    if (!frame.isConnected) {
      window.removeEventListener('message', onMessage);
      return;
    }
    if (event.origin !== PREVIEWPAD_ORIGIN || event.source !== frame.contentWindow) return;
    const message = event.data;
    if (!message || typeof message !== 'object' || message.version !== 1) return;
    switch (message.type) {
      case 'previewpad:ready':
        clearTimeout(waitTimer);
        sendFileText();
        break;
      case 'previewpad:rendered':
        body.classList.add('is-ready');
        // PreviewPad has a title bar of its own, so ours goes
        if (message.bar !== false) {
          ui.viewer.querySelector('.viewer-sheet').classList.add('has-bar');
        }
        break;
      case 'previewpad:close':
        closeViewer();
        break;
      case 'previewpad:download':
        downloadItem(item);
        break;
      case 'previewpad:error':
        showCodeInstead();
        break;
    }
  };
  window.addEventListener('message', onMessage);
  frame.src = `${PREVIEWPAD_ORIGIN}/embed`;
  showSheet(
    item.name || 'file',
    body,
    [{ label: 'Download', icon: 'download', run: () => downloadItem(item) }],
    { size: 'pad', info: sizeAndTime(item) },
  );
}

// Checks the pictures written into an HTML file as text (data: addresses)
async function hasExplicitPicture(html) {
  const pictures = html.matchAll(/data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/]+=*)/gi);
  let count = 0;
  for (const [, type, base64] of pictures) {
    if (++count > BUILT_IN_PICTURES_MAX) break;
    let bytes;
    try {
      bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    } catch {
      continue;
    }
    const file = new File([bytes], 'built-in', { type: type.toLowerCase() });
    const checkedImage = await checkImage(file, file.type, true);
    try {
      const verdict = await contentCheck.check(file, { img: checkedImage.img });
      if (verdict.explicit) return true;
    } finally {
      if (checkedImage.url) URL.revokeObjectURL(checkedImage.url);
    }
  }
  return false;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      copyTextWithoutClipboard(text);
    }
    toast('Copied', 'success');
  } catch (err) {
    reportError('Couldn\u2019t copy. Select the text and copy it yourself.', err);
  }
}

// Browsers only offer navigator.clipboard on https pages, so not while testing on a phone
function copyTextWithoutClipboard(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

viewport.addEventListener('pointermove', (event) => {
  lastPointer = toPercent(event.clientX, event.clientY);
  lastPointerAt = Date.now();
  lastPointerType = event.pointerType;
});

// Pasted things land under the mouse, unless it hasn't moved for a while
function pasteTarget(width, height) {
  const isRecentMouse = lastPointerType === 'mouse' && Date.now() - lastPointerAt < 15_000;
  return isRecentMouse ? lastPointer : viewCentreFor(width, height);
}

// Dragging the empty board moves it around
viewport.addEventListener('pointerdown', (down) => {
  if (down.button !== 0 || down.ctrlKey) return;
  if (![board, viewport, ui.empty].includes(down.target)) return;
  if (down.pointerType === 'touch') down.preventDefault();

  let savedDraft = false;
  if (editor && Date.now() - editorOpenedAt > EDITOR_GRACE_MS) {
    commitEditor();
    savedDraft = true;
  }
  const startPan = { x: panX, y: panY };
  const startedAt = Date.now();
  let hasMoved = false;
  trackPointer(down.pointerId, {
    move: (event) => {
      if (pinchStart || lastPinchAt > startedAt) return;
      if (!hasMoved) {
        if (distanceBetween(event, down) < PAN_START_PX) return;
        hasMoved = true;
        panning = true;
        viewMovedByUser = true;
        viewport.classList.add('panning');
      }
      setPan(startPan.x + event.clientX - down.clientX, startPan.y + event.clientY - down.clientY);
    },
    end: () => {
      if (hasMoved) {
        panning = false;
        viewport.classList.remove('panning');
      } else if (lastPinchAt <= startedAt && !savedDraft) {
        deselectItem();
      }
    },
  });
});

// The browser scrolls the page to show a focused field, which would shift the whole board
viewport.addEventListener('scroll', () => {
  if (viewport.scrollLeft || viewport.scrollTop) {
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }
});

// Whether the note under the mouse still has text to scroll to in that direction
function noteCanScroll(target, deltaY) {
  const scroller = target.closest('.item.kind-text pre, .item.editing textarea');
  if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) return false;
  if (deltaY > 0) return scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1;
  return deltaY < 0 && scroller.scrollTop > 0;
}

viewport.addEventListener(
  'wheel',
  (event) => {
    closeMenu();
    // Pinching on a trackpad arrives as a wheel event with ctrlKey set
    const isZooming = event.ctrlKey || event.metaKey;
    if (!isZooming && noteCanScroll(event.target, event.deltaY)) return;
    event.preventDefault();
    if (isZooming) setScale(scale * Math.exp(-event.deltaY * 0.0025), event.clientX, event.clientY);
    else setPan(panX - event.deltaX, panY - event.deltaY);
  },
  { passive: false },
);

viewport.addEventListener('dblclick', (event) => {
  if (isTouchScreen() || panning || Date.now() - editorOpenedAt < 500) return;
  if (board.classList.contains('stale')) return;

  const node = event.target.closest && event.target.closest('.item');
  if (node) {
    if (node.classList.contains('editing') || node.classList.contains('uploading')) return;
    if (node._item && node._item.kind === 'text') {
      if (canMove(node._item)) editNote(node._item);
    } else openViewer(node);
    return;
  }
  if (event.target.closest && event.target.closest('.corner, button, a')) return;
  const position = toPercent(event.clientX, event.clientY);
  openEditor(position.x, position.y);
});

viewport.addEventListener('contextmenu', (event) => {
  if (event.target.closest('textarea')) return;
  event.preventDefault();
  if (isTouchScreen() || event.pointerType === 'touch') return;
  if (board.classList.contains('stale')) return;
  const node = event.target.closest('.item');
  if (node && (node.classList.contains('uploading') || node.classList.contains('editing'))) return;
  if (node) openItemMenu(node, event.clientX, event.clientY);
  else openMenu(boardActions(event.clientX, event.clientY), event.clientX, event.clientY);
});
window.addEventListener(
  'pointerdown',
  (event) => {
    if (!ui.menu.hidden && !ui.menu.contains(event.target)) closeMenu();
  },
  true,
);
window.addEventListener('blur', closeMenu);
ui.viewer.addEventListener('click', (event) => {
  if (event.target === ui.viewer && !sheetLocked()) closeViewer();
});
ui.viewer.querySelector('.viewer-close').addEventListener('click', () => {
  if (!sheetLocked()) closeViewer();
});
ui.viewer.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeViewer();
  }
});
ui.menu.addEventListener('keydown', (event) => {
  const options = [...ui.menu.querySelectorAll('.ctx-item')];
  const index = options.indexOf(document.activeElement);
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    options[(index + 1) % options.length].focus();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    options[(index - 1 + options.length) % options.length].focus();
  } else if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    closeMenu();
  }
});

// The QR code for the Share panel, following ISO/IEC 18004: byte mode, medium error correction
// and versions 1 to 10, which is room for any board address

// Per version: error correction bytes per block, then groups of [blocks, data bytes in each]
const QR_BLOCKS = [
  null,
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [
    22,
    [
      [2, 38],
      [2, 39],
    ],
  ],
  [
    22,
    [
      [3, 36],
      [2, 37],
    ],
  ],
  [
    26,
    [
      [4, 43],
      [1, 44],
    ],
  ],
];

// Per version: rows and columns where the small alignment squares sit
const QR_ALIGNMENT = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const QR_MAX_VERSION = 10;

const QR_MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const qrCapacity = (version) =>
  QR_BLOCKS[version][1].reduce((total, [count, length]) => total + count * length, 0);

// Version 10 needs two bytes to say how long the text is, the smaller ones need one
const qrLengthBits = (version) => (version >= 10 ? 16 : 8);

// Multiplies in the finite field GF(256), which the error correction works in
function qrMultiply(left, right) {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((right >>> i) & 1) * left;
  }
  return product;
}

// Reed-Solomon error correction bytes, so the code still scans when part of it is covered
function qrErrorCorrection(data, degree) {
  const divisor = new Array(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = qrMultiply(divisor[j], root);
      if (j + 1 < degree) divisor[j] ^= divisor[j + 1];
    }
    root = qrMultiply(root, 2);
  }
  const remainder = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    divisor.forEach((coefficient, index) => {
      remainder[index] ^= qrMultiply(coefficient, factor);
    });
  }
  return remainder;
}

function qrDataBytes(textBytes, version) {
  const BYTE_MODE = 4;
  const capacity = qrCapacity(version);
  const bits = [];
  const put = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(BYTE_MODE, 4);
  put(textBytes.length, qrLengthBits(version));
  textBytes.forEach((byte) => put(byte, 8));
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  // The standard fills the space left over with these two bytes in turn
  for (let i = 0; data.length < capacity; i++) data.push(i % 2 ? 0x11 : 0xec);
  return data;
}

// Splits the data into blocks, adds error correction and mixes the blocks together
function qrCodewords(textBytes, version) {
  const [correctionLength, groups] = QR_BLOCKS[version];
  const data = qrDataBytes(textBytes, version);
  const blocks = [];
  let offset = 0;
  for (const [count, length] of groups) {
    for (let i = 0; i < count; i++) {
      const part = data.slice(offset, offset + length);
      blocks.push({ data: part, correction: qrErrorCorrection(part, correctionLength) });
      offset += length;
    }
  }
  const codewords = [];
  const longest = Math.max(...blocks.map((block) => block.data.length));
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.data.length) codewords.push(block.data[i]);
  }
  for (let i = 0; i < correctionLength; i++) {
    for (const block of blocks) codewords.push(block.correction[i]);
  }
  return codewords;
}

const squareGrid = (size) => Array.from({ length: size }, () => new Array(size).fill(false));

// The parts every QR code has: timing lines, corner squares, alignment squares and version.
// fixed marks those places, so the data goes around them
function qrDrawFrame(grid, version) {
  const { size, set } = grid;
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  const drawRings = (centreX, centreY, reach, lightRings) => {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const x = centreX + dx;
        const y = centreY + dy;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        const isInside = x >= 0 && x < size && y >= 0 && y < size;
        if (isInside) set(x, y, !lightRings.includes(ring));
      }
    }
  };
  drawRings(3, 3, 4, [2, 4]);
  drawRings(size - 4, 3, 4, [2, 4]);
  drawRings(3, size - 4, 4, [2, 4]);

  const lines = QR_ALIGNMENT[version];
  const first = lines[0];
  const last = lines[lines.length - 1];
  for (const y of lines) {
    for (const x of lines) {
      const isCorner =
        (x === first && y === first) || (x === last && y === first) || (x === first && y === last);
      if (!isCorner) drawRings(x, y, 2, [1]);
    }
  }

  if (version < 7) return;
  let remainder = version;
  for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  const bits = (version << 12) | remainder;
  for (let i = 0; i < 18; i++) {
    const isDark = ((bits >>> i) & 1) === 1;
    const far = size - 11 + (i % 3);
    const near = Math.floor(i / 3);
    set(far, near, isDark);
    set(near, far, isDark);
  }
}

// Tells the scanner which mask was used, twice, next to the corner squares
function qrDrawFormat({ size, set }, mask) {
  let remainder = mask;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const bits = ((mask << 10) | remainder) ^ 0x5412;
  const bit = (index) => ((bits >>> index) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

// The data runs up and down in columns two squares wide, starting at the bottom right
function qrDrawData({ size, dark, fixed }, codewords) {
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const goesUp = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = goesUp ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (fixed[y][x] || bitIndex >= codewords.length * 8) continue;
        dark[y][x] = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) === 1;
        bitIndex++;
      }
    }
  }
}

function qrApplyMask({ size, dark, fixed }, mask) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!fixed[y][x] && QR_MASKS[mask](x, y)) dark[y][x] = !dark[y][x];
    }
  }
}

// Scores how hard a code is to scan. Long runs, solid squares and shapes that look like the
// corner squares all count against it
function qrPenalty({ size, dark }) {
  let score = 0;
  const scoreLines = (isDarkAt) => {
    for (let lane = 0; lane < size; lane++) {
      let run = 0;
      let line = '';
      for (let cell = 0; cell < size; cell++) {
        const isDark = isDarkAt(lane, cell);
        run = cell > 0 && isDark === isDarkAt(lane, cell - 1) ? run + 1 : 1;
        line += isDark ? '1' : '0';
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      }
      for (const lookalike of ['10111010000', '00001011101']) {
        let found = line.indexOf(lookalike);
        while (found !== -1) {
          score += 40;
          found = line.indexOf(lookalike, found + 1);
        }
      }
    }
  };
  scoreLines((lane, cell) => dark[lane][cell]);
  scoreLines((lane, cell) => dark[cell][lane]);

  let darkCount = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (dark[y][x]) darkCount++;
      if (x === size - 1 || y === size - 1) continue;
      const colour = dark[y][x];
      const isSolid =
        colour === dark[y][x + 1] && colour === dark[y + 1][x] && colour === dark[y + 1][x + 1];
      if (isSolid) score += 3;
    }
  }
  const squares = size * size;
  return score + Math.floor(Math.abs(darkCount * 20 - squares * 10) / squares) * 10;
}

// Returns the code as rows of true (dark) and false (light)
function qrMatrix(text) {
  const textBytes = [...new TextEncoder().encode(text)];
  const fits = (version) => {
    const headerBytes = qrLengthBits(version) / 8 + 1;
    return textBytes.length + headerBytes <= qrCapacity(version);
  };
  let version = 1;
  while (version < QR_MAX_VERSION && !fits(version)) version++;

  const size = version * 4 + 17;
  const dark = squareGrid(size);
  const fixed = squareGrid(size);
  const set = (x, y, isDark) => {
    dark[y][x] = isDark;
    fixed[y][x] = true;
  };
  const grid = { size, dark, fixed, set };
  qrDrawFrame(grid, version);
  qrDrawFormat(grid, 0);
  qrDrawData(grid, qrCodewords(textBytes, version));

  // Try every mask and keep the one that is easiest to scan. Applying one twice takes it off
  const scores = QR_MASKS.map((_, mask) => {
    qrApplyMask(grid, mask);
    qrDrawFormat(grid, mask);
    const score = qrPenalty(grid);
    qrApplyMask(grid, mask);
    return score;
  });
  const best = scores.indexOf(Math.min(...scores));
  qrApplyMask(grid, best);
  qrDrawFormat(grid, best);
  return dark;
}

function qrSvg(text) {
  const MARGIN = 4;
  const dark = qrMatrix(text);
  const size = dark.length + MARGIN * 2;
  let squares = '';
  dark.forEach((row, y) =>
    row.forEach((isDark, x) => {
      if (isDark) squares += `M${x + MARGIN} ${y + MARGIN}h1v1h-1z`;
    }),
  );
  const svg = createSvgElement('svg', {
    viewBox: `0 0 ${size} ${size}`,
    class: 'share-qr',
    role: 'img',
    'aria-label': 'QR code for this board',
    'shape-rendering': 'crispEdges',
  });
  svg.append(
    createSvgElement('rect', { width: size, height: size, fill: '#fff' }),
    createSvgElement('path', { d: squares, fill: '#111' }),
  );
  return svg;
}

let sharePanel = null;

function buildSharePanel() {
  const url = `${location.origin}${BOARD_PATH}/`;
  const panel = createElement('div', 'share-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Open on another device');
  const iconButton = (className, icon, label) => {
    const button = createElement('button', className);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = iconSvg(icon);
    return button;
  };
  const head = createElement('div', 'share-head');
  const close = iconButton('share-icon', 'close', 'Close');
  close.addEventListener('click', () => closeShare({ refocus: true }));
  head.append(createElement('span', 'share-title', 'Open on another device'), close);
  const code = createElement('div', 'share-code');
  code.append(qrSvg(url), createElement('span', 'share-note', 'Scan with your phone camera'));
  const link = createElement('div', 'share-link');
  const copy = iconButton('share-icon', 'copy', 'Copy link');
  let copiedTimer = 0;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      await copyText(url);
    }
    copy.innerHTML = iconSvg('check');
    copy.classList.add('done');
    copy.setAttribute('aria-label', 'Copied');
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copy.innerHTML = iconSvg('copy');
      copy.classList.remove('done');
      copy.setAttribute('aria-label', 'Copy link');
    }, 1500);
  });
  const withPath = !!BOARD_PATH;
  link.append(
    createElement(
      'span',
      `share-url${withPath ? ' with-path' : ''}`,
      new URL(url).host + (withPath ? BOARD_PATH : ''),
    ),
    copy,
  );
  panel.append(head, code, link);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeShare({ refocus: true });
    }
  });
  document.body.appendChild(panel);
  return panel;
}

const shareOpen = () => !!sharePanel && sharePanel.classList.contains('open');

function placeSharePanel() {
  const bar = ui.share.closest('.corner').getBoundingClientRect();
  sharePanel.style.top = `${Math.round(bar.bottom + 8)}px`;
  sharePanel.style.left = `${Math.round(bar.left)}px`;
}

function openShare() {
  closeMenu();
  if (!sharePanel) sharePanel = buildSharePanel();
  placeSharePanel();
  sharePanel.classList.add('open');
  fitShareUrl();
  ui.share.setAttribute('aria-expanded', 'true');
}

function fitShareUrl() {
  const label = sharePanel && sharePanel.querySelector('.share-url.with-path');
  if (!label) return;
  label.style.fontSize = '';
  let size = parseFloat(getComputedStyle(label).fontSize);
  while (label.scrollWidth > label.clientWidth && size > 8) {
    size -= 0.5;
    label.style.fontSize = `${size}px`;
  }
}

function closeShare({ refocus = false } = {}) {
  if (!shareOpen()) return;
  sharePanel.classList.remove('open');
  ui.share.setAttribute('aria-expanded', 'false');
  if (refocus) ui.share.focus({ preventScroll: true });
}

// The Note button adds a note in the middle of the screen, or can be dragged to a place
let noteDroppedAt = 0;
ui.addText.addEventListener('pointerdown', (down) => {
  if (down.button !== 0) return;
  down.preventDefault();
  let ghost = null;
  trackPointer(down.pointerId, {
    move: (event) => {
      if (!ghost) {
        if (distanceBetween(event, down) < DRAG_THRESHOLD_PX * 2) return;
        ghost = createElement('div', 'note-ghost');
        document.body.appendChild(ghost);
      }
      const half = (NOTE_SIZE * scale) / 2;
      ghost.style.transform = `translate(${event.clientX - half}px, ${event.clientY - half}px) scale(${scale}) rotate(-2deg)`;
    },
    end: (event) => {
      if (!ghost) return;
      ghost.remove();
      noteDroppedAt = Date.now();
      const under = document.elementFromPoint(event.clientX, event.clientY);
      if (event.type !== 'pointerup' || !under || !viewport.contains(under)) return;
      const half = (NOTE_SIZE * scale) / 2;
      const spot = toPercent(event.clientX - half, event.clientY - half);
      openEditor(spot.x, spot.y);
    },
  });
});
ui.addText.addEventListener('click', () => {
  // The click that ends a drag isn't a second note
  if (Date.now() - noteDroppedAt < 600) return;
  const spot = viewCentreFor(NOTE_SIZE, NOTE_SIZE);
  openEditor(spot.x, spot.y, { centre: true });
});

// The picture check takes a few seconds to download, so it starts while a file is being picked
const prepareContentCheck = () => contentCheck && contentCheck.prepare();

ui.fileInput.addEventListener('click', () => {
  prepareContentCheck();
  showWaitingCard();
});
ui.fileInput.addEventListener('cancel', hideWaitingCard);
ui.fileInput.addEventListener('change', () => {
  hideWaitingCard();
  uploadFiles(ui.fileInput.files, uploadTarget(PICTURE_WIDTH, PICTURE_HEIGHT));
  menuUploadTarget = null;
  ui.fileInput.value = '';
});
ui.paste.addEventListener('click', () => {
  prepareContentCheck();
  pasteFromClipboard(viewCentreFor(NOTE_SIZE, NOTE_SIZE));
});

ui.refresh.addEventListener('click', async () => {
  lastChangeAt = Date.now();
  if (ui.refresh.classList.contains('spinning')) {
    fetchItems({ force: true });
    return;
  }
  ui.refresh.classList.add('spinning');
  ui.refresh.setAttribute('aria-busy', 'true');
  try {
    await Promise.all([
      fetchItems({ force: true }),
      new Promise((resolve) => setTimeout(resolve, REFRESH_SPIN_MS)),
    ]);
  } finally {
    ui.refresh.classList.remove('spinning');
    ui.refresh.removeAttribute('aria-busy');
  }
});

document.addEventListener('paste', (event) => {
  if (!event.clipboardData || isSheetOpen()) return;
  const files = filesFrom(event.clipboardData);
  if (files.length) {
    event.preventDefault();
    uploadFiles(files, pasteTarget(PICTURE_WIDTH, PICTURE_HEIGHT));
    return;
  }
  if (editor && event.target === editor.textarea) return;
  const text = event.clipboardData.getData('text/plain');
  if (!text.trim()) return;
  event.preventDefault();
  const target = pasteTarget(NOTE_SIZE, NOTE_SIZE);
  addText(text, findFreeSpot(target.x, target.y, NOTE_SIZE, NOTE_SIZE));
});

const isSheetOpen = () => !ui.viewer.hidden;
const dragTypes = (event) => Array.from((event.dataTransfer && event.dataTransfer.types) || []);

function isDroppable(event) {
  const types = dragTypes(event);
  // Text dragged into a note or another field is the browser's to handle
  if (!types.includes('Files') && event.target.closest && event.target.closest('textarea, input')) {
    return false;
  }
  return ['Files', 'text/plain', 'text/uri-list'].some((type) => types.includes(type));
}

// A drag of the board's own item, or one over an open window, is refused so it can't be added twice
const isRefusedDrag = (event) => dragTypes(event).includes(OWN_ITEM_TYPE) || isSheetOpen();

// dragenter and dragleave also fire for everything inside the page, so they are counted
let dragDepth = 0;

document.addEventListener('dragenter', (event) => {
  if (isRefusedDrag(event) || !isDroppable(event)) return;
  event.preventDefault();
  dragDepth++;
  ui.dropOverlay.hidden = false;
});
document.addEventListener('dragover', (event) => {
  if (isRefusedDrag(event)) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'none';
    return;
  }
  if (!isDroppable(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  edgePan(event.clientX, event.clientY, 2.5);
});
document.addEventListener('dragleave', (event) => {
  if (isRefusedDrag(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) ui.dropOverlay.hidden = true;
});
document.addEventListener('drop', (event) => {
  dragDepth = 0;
  ui.dropOverlay.hidden = true;
  if (isRefusedDrag(event)) {
    event.preventDefault();
    return;
  }
  if (!isDroppable(event)) return;
  event.preventDefault();
  addDropped(event.dataTransfer, toPercent(event.clientX, event.clientY));
});

function addDropped(dataTransfer, pos) {
  const dropped = droppedFolders(dataTransfer);
  if (dropped.folders.length) {
    dropped.folders.forEach((folder) => zipAndUpload(folder, pos));
    if (dropped.files.length) uploadFiles(dropped.files, pos);
    return;
  }
  const files = Array.from(dataTransfer.files || []);
  const links = linksFromUriList(dataTransfer.getData('text/uri-list') || '');
  const text = (dataTransfer.getData('text/plain') || links).trim();
  if (addPasted({ files, text }, pos)) return;
  if (Array.from(dataTransfer.types || []).includes('Files')) {
    reportError(
      'That app didn\u2019t hand over the file. Save it to your computer first, or copy and paste it.',
    );
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(pollTimer);
    clearTimeout(idleTimer);
    if (!showingProblem()) setStatus('idle');
  } else {
    onReturn();
    if (uploadsRunning) keepScreenOn();
  }
});
window.addEventListener('focus', onReturn);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) onReturn();
});

const activityEvents = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'];
activityEvents.forEach((type) => window.addEventListener(type, markActivity, { passive: true }));
window.addEventListener('online', () => fetchItems());
window.addEventListener('offline', () => setStatus('error', 'You’re offline.'));
ui.status.addEventListener('click', () => {
  if (ui.status.classList.contains('error')) toast(ui.status.title, 'error');
});
window.addEventListener('resize', () => {
  if (scale < minScale()) {
    scale = minScale();
    updateZoomLabel();
  }
  setPan(panX, panY);
  render();
  if (shareOpen()) {
    placeSharePanel();
    fitShareUrl();
  }
});

ui.zoomIn.addEventListener('click', () => zoomBy(ZOOM_STEP));
ui.zoomOut.addEventListener('click', () => zoomBy(1 / ZOOM_STEP));
ui.zoomReset.addEventListener('click', () => {
  fitView();
  // On a computer the button's title already says this
  if (isTouchScreen() && isFirstTime('sharing-board-tip-fill')) {
    toast('The % button zooms to fit everything on the board.');
  }
});
ui.share.addEventListener('click', () => {
  if (shareOpen()) closeShare();
  else openShare();
});
window.addEventListener(
  'pointerdown',
  (event) => {
    if (shareOpen() && !sharePanel.contains(event.target) && !ui.share.contains(event.target)) {
      closeShare();
    }
  },
  true,
);

document.addEventListener('keydown', (event) => {
  if (event.target.closest && event.target.closest('input, textarea, [contenteditable]')) return;
  if (!ui.menu.hidden && ui.menu.contains(event.target)) return;
  if (isSheetOpen()) return;
  if (event.key === 'Escape') {
    if (shareOpen()) closeShare({ refocus: true });
    else if (!ui.menu.hidden) closeMenu();
    else deselectItem();
    return;
  }
  const run = shortcutFor(event);
  if (!run) return;
  event.preventDefault();
  run();
});

// What a key press does on the board, or null
function shortcutFor(event) {
  const node = selectedId ? nodes.get(selectedId) : null;
  const isMenuKey = event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
  if (isMenuKey && node) {
    return () => {
      const rect = node.getBoundingClientRect();
      const x = rect.left + Math.min(24, rect.width / 2);
      const y = rect.top + Math.min(24, rect.height / 2);
      openItemMenu(node, x, y);
    };
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
    if (!node || String(window.getSelection())) return null;
    const copy = itemActions(node._item, node).find((action) => action.id === 'copy');
    return copy ? copy.run : null;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  switch (event.key) {
    case '+':
    case '=':
      return () => zoomBy(ZOOM_STEP);
    case '-':
    case '_':
      return () => zoomBy(1 / ZOOM_STEP);
    case '0':
      return fitView;
    case 'Enter':
      return node && (() => openViewer(node));
    case 'Delete':
    case 'Backspace':
      return node && canDelete(node._item) ? () => deleteItem(node._item, node) : null;
    default:
      return null;
  }
}

window.addEventListener('error', (event) => reportError('Something went wrong.', event.error));
window.addEventListener('unhandledrejection', (event) =>
  reportError('Something went wrong.', event.reason),
);

function hexToRgb(hex) {
  const fullHex = hex.length === 4 ? hex.replace(/[0-9a-f]/g, '$&$&') : hex;
  return [1, 3, 5].map((start) => parseInt(fullHex.slice(start, start + 2), 16));
}

// True if dark text reads better on the colour than white text does (the WCAG formula)
function isPaleColour(rgb) {
  const [red, green, blue] = rgb.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179;
}

// Puts the four colours from settings.js over the ones in style.css. A colour that is already
// right is left alone, along with the shades that go with it
function applyColours(colours) {
  const root = document.documentElement;
  const setIfChanged = (name, value) => {
    if (getComputedStyle(root).getPropertyValue(name).trim() === value) return false;
    root.style.setProperty(name, value);
    return true;
  };
  if (setIfChanged('--board', colours.background)) {
    const theme = document.querySelector('meta[name="theme-color"]');
    if (theme) theme.content = colours.background;
  }
  setIfChanged('--ink', colours.text);
  if (setIfChanged('--accent', colours.accent)) {
    root.style.setProperty('--accent-rgb', hexToRgb(colours.accent).join(', '));
  }
  if (setIfChanged('--note', colours.note)) {
    const rgb = hexToRgb(colours.note);
    const isPale = isPaleColour(rgb);
    const fold = rgb.map((channel) =>
      Math.round(isPale ? channel * 0.82 : channel + (255 - channel) * 0.3),
    );
    root.style.setProperty('--note-fold', `rgb(${fold.join(', ')})`);
    root.style.setProperty('--note-ink', isPale ? '#1b1b1f' : '#ffffff');
    root.style.setProperty(
      '--note-muted',
      isPale ? 'rgba(27, 27, 31, 0.62)' : 'rgba(255, 255, 255, 0.72)',
    );
  }
}

// The board's name as a short tag, so the maker can see which boards people come from
function boardTag(name) {
  const tag = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
  return !tag || tag === 'sharingboard' ? 'sharingboard-public' : tag;
}

function applyLabels() {
  document.title = SETTINGS.boardName;
  $('.brand').textContent = SETTINGS.boardName;
  $('#lock-title').textContent = SETTINGS.boardName;
  $('#lock-form').addEventListener('submit', unlockBoard);
  $('.empty-sub').textContent =
    SETTINGS.expireAfterHours === null
      ? 'Things stay here until they are deleted.'
      : `Everything disappears after ${expiryWords(SETTINGS.expireAfterHours)}.`;
  const credit = $('.credit');
  const maker = $('.credit-maker');
  maker.href = `https://madebyazan.com/?from=${boardTag(SETTINGS.boardName)}`;
  // Math.max in case the device's clock is wrong
  maker.textContent = `©madebyazan ${Math.max(2026, new Date().getFullYear())}`;
  if (!SETTINGS.showCredit) {
    credit.remove();
  } else if (/^https?:\/\//.test(REPO_LINK)) {
    const link = createElement('a', 'credit-link', 'Get your own board');
    link.href = REPO_LINK;
    link.target = '_blank';
    link.rel = 'noopener';
    credit.append(link);
  }
}

setInterval(refreshMeta, 60_000);

applyLabels();

showHome();
armIdleTimer();
fetchItems();

// Made by madebyazan. MIT licence, see LICENSE.
