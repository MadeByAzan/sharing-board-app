// Sharing Board. Copyright (c) 2026 madebyazan, https://madebyazan.com/?from=github. MIT licence: keep this notice.

// Keeps adult pictures and links off the board. Everything here runs in the visitor's browser,
// before a file is uploaded, so nothing is sent away to be checked
window.ExplicitCheck = (() => {
  'use strict';

  const MODEL_NAME = 'MobileNetV2';
  const MODEL_SCRIPTS = ['model.min.js', 'group1-shard1of1.min.js', 'lib.min.js'].map(
    (name) => `/vendor/model/${name}`,
  );
  const VIDEO_FRAMES = 10;
  const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|mkv|avi|3gp)$/i;

  // The model sorts a picture into five groups, c0 to c4. These are the ones that count
  const EXPLICIT_CLASSES = ['c1', 'c3', 'c4'];
  const EXPLICIT_THRESHOLD = 0.5;
  const MODEL_INPUT_PX = 224;
  // A tiny zip can unpack to something enormous, so unpacking stops here
  const INFLATED_MAX_BYTES = 256 * 1024 * 1024;
  let imageModel = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`could not load ${src}`));
      document.head.appendChild(script);
    });
  }

  // About 5 MB, so it is only fetched once someone adds a file
  function loadImageModel() {
    if (!imageModel) {
      imageModel = (async () => {
        for (const src of MODEL_SCRIPTS) await loadScript(src);
        return window.imagemodel.load(MODEL_NAME);
      })();
      imageModel.catch(() => {
        imageModel = null;
      });
    }
    return imageModel;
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
      img.src = src;
    });
  }

  const IMAGE_NAME = /\.(png|jpe?g|jfif|gif|webp|avif|apng|svg|bmp|ico|heic|heif|tiff?)$/i;
  const ARCHIVE_MEDIA =
    /\.(jpe?g|jfif|png|apng|gif|webp|avif|bmp|heic|heif|tiff?|mp4|m4v|mov|webm)$/i;
  const MEDIA_TYPES = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    png: 'image/png',
    apng: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    heic: 'image/heic',
    heif: 'image/heif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
  };
  const CONTAINER_MAX_ITEMS = 200;

  // If the check itself breaks, the file is let through and skipped says why
  async function check(file, { img = null } = {}) {
    const result = {
      explicit: false,
      unreadable: false,
      container: null,
      score: 0,
      frames: 0,
      worst: [],
      skipped: null,
      ms: 0,
    };
    let started = 0;
    try {
      const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      const container = containerKind(head);
      const media =
        img ||
        isVideo(file) ||
        (file.type || '').startsWith('image/') ||
        IMAGE_NAME.test(file.name || '') ||
        imageKind(head);
      // A zip can hide behind another kind of file
      const hiddenZip = !container && (await readZipEnd(file)) !== null;
      if (!container && !media && !hiddenZip) return result;
      const model = await loadImageModel();
      started = performance.now();

      const input = document.createElement('canvas');
      input.width = MODEL_INPUT_PX;
      input.height = MODEL_INPUT_PX;
      const ctx = input.getContext('2d');
      const isExplicit = async (source) => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, MODEL_INPUT_PX, MODEL_INPUT_PX);
        ctx.drawImage(source, 0, 0, MODEL_INPUT_PX, MODEL_INPUT_PX);
        const predictions = await model.classify(input, 5);
        const score = predictions
          .filter((prediction) => EXPLICIT_CLASSES.includes(prediction.className))
          .reduce((sum, prediction) => sum + prediction.probability, 0);
        result.frames++;
        if (score >= result.score) {
          result.score = score;
          result.worst = predictions;
        }
        return score >= EXPLICIT_THRESHOLD;
      };
      if (container) {
        result.container = container;
        result.explicit = await containerLooksExplicit(file, container, isExplicit);
        return result;
      }
      if (media) {
        result.explicit = await mediaLooksExplicit(file, img, head, isExplicit, () => {
          result.unreadable = true;
        });
      }
      if (
        !result.explicit &&
        hiddenZip &&
        (await containerLooksExplicit(file, 'zip', isExplicit))
      ) {
        result.explicit = true;
        result.container = 'zip';
      }
    } catch (err) {
      console.warn('Upload check skipped:', err);
      result.skipped = (err && err.message) || String(err);
    } finally {
      if (started) result.ms = performance.now() - started;
    }
    return result;
  }

  async function mediaLooksExplicit(file, img, head, isExplicit, onUnreadable) {
    if (isVideo(file)) return videoLooksExplicit(file, isExplicit);
    const kind = imageKind(head);
    if (kind === 'image/gif') {
      try {
        return await gifLooksExplicit(new Uint8Array(await file.arrayBuffer()), isExplicit);
      } catch (err) {
        console.warn('GIF frames could not be read; checking the first frame only:', err);
      }
    } else if (kind) {
      try {
        let explicit = await animatedLooksExplicit(file, kind, isExplicit);
        if (
          explicit === null &&
          !('ImageDecoder' in window) &&
          (kind === 'image/webp' || kind === 'image/png')
        ) {
          explicit = await repackagedLooksExplicit(
            new Uint8Array(await file.arrayBuffer()),
            kind,
            isExplicit,
          );
        }
        if (explicit !== null) return explicit;
      } catch (err) {
        console.warn('Animation frames could not be read; checking the first frame only:', err);
      }
    }
    let url = null;
    try {
      if (!img) {
        url = URL.createObjectURL(file);
        try {
          img = await loadImage(url);
        } catch (err) {
          if (!/timed out/.test(err.message)) onUnreadable();
          throw err;
        }
      }
      return await isExplicit(img);
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  // A zip's directory is found from the record at its very end, which a comment can follow
  const ZIP_END_LENGTH = 22;
  const ZIP_TAIL_BYTES = 65558;

  async function readZipEnd(file) {
    const tail = new Uint8Array(
      await file.slice(Math.max(0, file.size - ZIP_TAIL_BYTES)).arrayBuffer(),
    );
    for (let i = tail.length - ZIP_END_LENGTH; i >= 0; i--) {
      const isEnd =
        tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6;
      if (!isEnd) continue;
      const view = new DataView(tail.buffer, i);
      return {
        position: file.size - tail.length + i,
        count: view.getUint16(10, true),
        size: view.getUint32(12, true),
        offset: view.getUint32(16, true),
      };
    }
    return null;
  }

  function containerKind(head) {
    if (ascii(head, 0, Math.min(head.length, 1024)).includes('%PDF-')) return 'pdf';
    if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return 'zip';
    return null;
  }

  // Picks at most max items, evenly across the list
  const spread = (list, max) =>
    list.length <= max
      ? list
      : Array.from({ length: max }, (_, index) => list[Math.floor((index * list.length) / max)]);

  async function containerLooksExplicit(file, kind, isExplicit) {
    if (kind === 'pdf') {
      for (const stream of spread(
        pdfImageStreams(new Uint8Array(await file.arrayBuffer())),
        CONTAINER_MAX_ITEMS,
      )) {
        let source = null;
        try {
          source = await pdfImageSource(stream);
        } catch {
          continue;
        }
        if (!source) continue;
        if (source instanceof Blob) {
          if (
            await innerLooksExplicit(
              new File([source], 'image.jpg', { type: 'image/jpeg' }),
              isExplicit,
            )
          ) {
            return true;
          }
        } else if (await isExplicit(source)) {
          return true;
        }
      }
      return false;
    }
    for (const entry of spread(await zipMediaEntries(file), CONTAINER_MAX_ITEMS)) {
      let inner = null;
      try {
        inner = await zipEntryFile(file, entry);
      } catch {
        continue;
      }
      if (inner && (await innerLooksExplicit(inner, isExplicit))) return true;
    }
    return false;
  }

  async function innerLooksExplicit(inner, isExplicit) {
    try {
      const head = new Uint8Array(await inner.slice(0, 16).arrayBuffer());
      return await mediaLooksExplicit(inner, null, head, isExplicit, () => {});
    } catch {
      return false;
    }
  }

  function indexOfBytes(bytes, text, from) {
    const first = text.charCodeAt(0);
    for (
      let i = bytes.indexOf(first, from);
      i !== -1 && i <= bytes.length - text.length;
      i = bytes.indexOf(first, i + 1)
    ) {
      let matched = 1;
      while (matched < text.length && bytes[i + matched] === text.charCodeAt(matched)) matched++;
      if (matched === text.length) return i;
    }
    return -1;
  }

  // Finds the pictures in a PDF by looking for its streams, which is enough without a PDF reader
  function pdfImageStreams(bytes) {
    const found = [];
    let position = -6;
    for (;;) {
      position = indexOfBytes(bytes, 'stream', position + 6);
      if (position === -1) break;
      // This one is the end of "endstream"
      if (bytes[position - 1] === 0x64) continue;
      let start = position + 6;
      if (bytes[start] === 0x0d) start++;
      if (bytes[start] !== 0x0a) continue;
      start++;
      const from = Math.max(0, position - 2048);
      const before = ascii(bytes, from, position - from);
      if (!/>>\s*$/.test(before)) continue;
      let end = indexOfBytes(bytes, 'endstream', start);
      if (end === -1) break;
      const next = end + 9;
      while (end > start && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) end--;
      const details = before.slice(before.lastIndexOf('obj') + 3);
      if (/\/Subtype\s*\/Image\b/.test(details)) {
        found.push({ details, data: bytes.subarray(start, end) });
      }
      position = next - 6;
    }
    return found;
  }

  async function pdfImageSource({ details, data }) {
    const numberOf = (key) => {
      const match = details.match(new RegExp(String.raw`/${key}\s+(\d+)`));
      return match ? Number(match[1]) : 0;
    };
    const width = numberOf('Width');
    const height = numberOf('Height');
    if (width < 48 || height < 48 || width * height > GIF_MAX_PIXELS) return null;
    const filter = (details.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/) || [])[1] || '';
    if (/DCTDecode/.test(filter) && !/FlateDecode/.test(filter)) {
      return new Blob([data], { type: 'image/jpeg' });
    }
    if (
      filter.replace(/[[\]\s]/g, '') !== '/FlateDecode' ||
      numberOf('BitsPerComponent') !== 8 ||
      /\/Indexed/.test(details)
    ) {
      return null;
    }
    const inflated = await inflate(new Blob([data]), 'deflate');
    if (!inflated) return null;
    const raw = new Uint8Array(await inflated.arrayBuffer());
    const predicted = numberOf('Predictor') >= 10;
    const named = /\/DeviceRGB/.test(details)
      ? 3
      : /\/DeviceGray/.test(details)
        ? 1
        : /\/DeviceCMYK/.test(details)
          ? 4
          : 0;
    const channels =
      named ||
      [3, 1, 4].find((count) => raw.length === (width * count + (predicted ? 1 : 0)) * height);
    if (!channels || raw.length < (width * channels + (predicted ? 1 : 0)) * height) return null;
    const pixels = predicted ? unpredictRows(raw, width, height, channels) : raw;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(width, height);
    for (let source = 0, target = 0; target < out.data.length; source += channels, target += 4) {
      if (channels === 1) {
        out.data[target] = out.data[target + 1] = out.data[target + 2] = pixels[source];
      } else if (channels === 3) {
        out.data[target] = pixels[source];
        out.data[target + 1] = pixels[source + 1];
        out.data[target + 2] = pixels[source + 2];
      } else {
        const black = pixels[source + 3];
        out.data[target] = 255 - Math.min(255, pixels[source] + black);
        out.data[target + 1] = 255 - Math.min(255, pixels[source + 1] + black);
        out.data[target + 2] = 255 - Math.min(255, pixels[source + 2] + black);
      }
      out.data[target + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    return canvas;
  }

  // PDF and PNG store each row as the difference from its neighbours. This adds them back up
  function unpredictRows(raw, width, height, channels) {
    const stride = width * channels;
    const out = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
      const type = raw[y * (stride + 1)];
      const src = y * (stride + 1) + 1;
      const row = y * stride;
      for (let x = 0; x < stride; x++) {
        const left = x >= channels ? out[row + x - channels] : 0;
        const above = y ? out[row - stride + x] : 0;
        const aboveLeft = x >= channels && y ? out[row - stride + x - channels] : 0;
        let value = raw[src + x];
        if (type === 1) value += left;
        else if (type === 2) value += above;
        else if (type === 3) value += (left + above) >> 1;
        else if (type === 4) {
          const leftDistance = Math.abs(above - aboveLeft);
          const aboveDistance = Math.abs(left - aboveLeft);
          const aboveLeftDistance = Math.abs(left + above - 2 * aboveLeft);
          value +=
            leftDistance <= aboveDistance && leftDistance <= aboveLeftDistance
              ? left
              : aboveDistance <= aboveLeftDistance
                ? above
                : aboveLeft;
        }
        out[row + x] = value & 255;
      }
    }
    return out;
  }

  // Lists the pictures and videos in a zip, without unpacking anything yet
  async function zipMediaEntries(file) {
    const end = await readZipEnd(file);
    if (!end) return [];
    const directoryStart = end.position - end.size;
    // Bytes in front of the zip move everything along by the same amount
    const shift = directoryStart - end.offset;
    if (end.offset === 0xffffffff || directoryStart < 0 || shift < 0) return [];
    const directory = new Uint8Array(
      await file.slice(directoryStart, directoryStart + end.size).arrayBuffer(),
    );
    const view = new DataView(directory.buffer);
    const entries = [];
    let position = 0;
    for (let i = 0; i < end.count && position + 46 <= directory.length; i++) {
      if (view.getUint32(position, true) !== 0x02014b50) break;
      const isEncrypted = (view.getUint16(position + 8, true) & 1) === 1;
      const method = view.getUint16(position + 10, true);
      const packedSize = view.getUint32(position + 20, true);
      const nameLength = view.getUint16(position + 28, true);
      const extraLength = view.getUint16(position + 30, true);
      const commentLength = view.getUint16(position + 32, true);
      const name = new TextDecoder().decode(
        directory.subarray(position + 46, position + 46 + nameLength),
      );
      const canUnpack =
        !isEncrypted &&
        (method === 0 || method === 8) &&
        packedSize > 0 &&
        packedSize !== 0xffffffff;
      if (canUnpack && ARCHIVE_MEDIA.test(name)) {
        const offset = view.getUint32(position + 42, true) + shift;
        entries.push({ name, method, packedSize, offset });
      }
      position += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  }

  async function inflate(blob, format) {
    const reader = blob.stream().pipeThrough(new DecompressionStream(format)).getReader();
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(parts);
      size += value.length;
      if (size > INFLATED_MAX_BYTES) {
        reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
  }

  async function zipEntryFile(file, entry) {
    const header = new DataView(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
    if (header.getUint32(0, true) !== 0x04034b50) return null;
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    let blob = file.slice(start, start + entry.packedSize);
    if (entry.method === 8) blob = await inflate(blob, 'deflate-raw');
    if (!blob) return null;
    const base = entry.name.split('/').pop();
    return new File([blob], base, { type: MEDIA_TYPES[base.split('.').pop().toLowerCase()] || '' });
  }

  // Some videos can't jump to a time, so they are played fast and looked at on the way
  async function playThrough(video, times, isExplicit) {
    const nextFrame = () =>
      new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            video.removeEventListener('ended', finish);
            resolve();
          }
        };
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(finish);
        else requestAnimationFrame(finish);
        video.addEventListener('ended', finish);
        setTimeout(finish, 1000);
      });
    const started = Date.now();
    video.currentTime = 0;
    video.playbackRate = 8;
    let next = 0;
    try {
      await video.play();
      while (next < times.length && !video.ended) {
        if (Date.now() - started > 120_000) throw new Error('video play-through timed out');
        await nextFrame();
        if (video.currentTime < times[next] && !video.ended) continue;
        video.pause();
        if (await isExplicit(video)) return true;
        while (next < times.length && times[next] <= video.currentTime) next++;
        if (next < times.length && !video.ended) await video.play();
      }
      return false;
    } finally {
      video.pause();
    }
  }

  function isVideo(file) {
    return (file.type || '').startsWith('video/') || VIDEO_EXT.test(file.name || '');
  }

  async function videoLooksExplicit(file, isExplicit) {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const waitFor = (event, timeoutMs = 10_000) =>
      new Promise((resolve, reject) => {
        const done = (finish) => () => {
          clearTimeout(timer);
          video.removeEventListener(event, onEvent);
          video.removeEventListener('error', bad);
          finish();
        };
        const onEvent = done(resolve);
        const bad = done(() => reject(new Error('this browser can\u2019t play this video')));
        const timer = setTimeout(
          done(() => reject(new Error(`video ${event} timed out`))),
          timeoutMs,
        );
        video.addEventListener(event, onEvent);
        video.addEventListener('error', bad);
      });
    try {
      const loaded = waitFor('loadeddata');
      video.src = url;
      await loaded;
      let duration = video.duration;
      if (!Number.isFinite(duration)) {
        const known = waitFor('durationchange');
        video.currentTime = 1e9;
        await known.catch(() => {});
        duration = Number.isFinite(video.duration) ? video.duration : 0;
      }

      const buffered = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
      const length = Math.max(duration, buffered);
      const times =
        length > 0
          ? Array.from(
              { length: VIDEO_FRAMES },
              (_, index) => ((index + 0.5) / VIDEO_FRAMES) * length,
            )
          : [0];
      const seekable = video.seekable.length
        ? video.seekable.end(video.seekable.length - 1)
        : length;
      if (seekable + 0.25 < times[times.length - 1]) {
        return await playThrough(video, times, isExplicit);
      }
      for (const time of times) {
        const seeked = waitFor('seeked');
        video.currentTime = time;
        await seeked;
        if (await isExplicit(video)) return true;
      }
      return false;
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }

  function imageKind(head) {
    const tag = (start, end) => String.fromCharCode(...head.subarray(start, end));
    if (tag(0, 4) === 'GIF8') return 'image/gif';
    if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'image/webp';
    if (head[0] === 0x89 && tag(1, 4) === 'PNG') return 'image/png';
    if (tag(4, 8) === 'ftyp' && /^avi[fs]$/.test(tag(8, 12))) return 'image/avif';
    return null;
  }

  // Returns null when the browser can't read the frames, so another way can be tried
  async function animatedLooksExplicit(file, type, isExplicit) {
    if (!('ImageDecoder' in window) || !(await window.ImageDecoder.isTypeSupported(type))) {
      return null;
    }
    const decoder = new window.ImageDecoder({ data: await file.arrayBuffer(), type });
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      if (!track || !track.animated) return null;
      await decoder.completed;
      const count = track.frameCount;
      if (count < 2) return null;
      const total = Math.min(count, GIF_MAX_CHECKED);
      for (let checked = 0; checked < total; checked++) {
        const { image } = await decoder.decode({
          frameIndex: Math.floor((checked * count) / total),
        });
        try {
          if (await isExplicit(image)) return true;
        } finally {
          image.close();
        }
      }
      return false;
    } finally {
      decoder.close();
    }
  }

  const CRC_TABLE = Array.from({ length: 256 }, (_, byte) => {
    let crc = byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    return crc >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  const readUint32 = (bytes, offset) =>
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0;
  const readUint24 = (bytes, offset) =>
    bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
  const ascii = (bytes, offset, length) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));

  function pngChunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  }

  // Copyright (c) 2026 madebyazan. MIT licence.

  // For browsers without ImageDecoder: turns every frame of an animated PNG into a PNG of its own
  function apngFrames(bytes) {
    const chunks = [];
    for (let position = 8; position + 8 <= bytes.length; ) {
      const len = readUint32(bytes, position);
      chunks.push({
        type: ascii(bytes, position + 4, 4),
        data: bytes.subarray(position + 8, position + 8 + len),
      });
      position += 12 + len;
    }
    if (!chunks.some((chunk) => chunk.type === 'acTL')) return null;
    const header = chunks.find((chunk) => chunk.type === 'IHDR').data;
    const shared = chunks.filter((chunk) =>
      ['PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT'].includes(chunk.type),
    );
    const frames = [];
    let frame = null;
    for (const chunk of chunks) {
      if (chunk.type === 'fcTL') {
        const fields = chunk.data;
        frame = {
          width: readUint32(fields, 4),
          height: readUint32(fields, 8),
          x: readUint32(fields, 12),
          y: readUint32(fields, 16),
          dispose: fields[24],
          blend: fields[25],
          data: [],
        };
        frames.push(frame);
      } else if (chunk.type === 'IDAT' && frame) {
        frame.data.push(chunk.data);
      } else if (chunk.type === 'fdAT' && frame) {
        frame.data.push(chunk.data.subarray(4));
      }
    }
    const signature = bytes.subarray(0, 8);
    return frames
      .filter((frame) => frame.data.length)
      .map((frame) => {
        const head = new Uint8Array(header);
        new DataView(head.buffer).setUint32(0, frame.width);
        new DataView(head.buffer).setUint32(4, frame.height);
        const parts = [
          signature,
          pngChunk('IHDR', head),
          ...shared.map((chunk) => pngChunk(chunk.type, chunk.data)),
          ...frame.data.map((data) => pngChunk('IDAT', data)),
          pngChunk('IEND', new Uint8Array(0)),
        ];
        return {
          x: frame.x,
          y: frame.y,
          width: frame.width,
          height: frame.height,
          dispose: frame.dispose,
          blend: frame.blend,
          image: new Blob(parts, { type: 'image/png' }),
        };
      });
  }

  // The same for an animated WebP
  function webpFrames(bytes) {
    const frames = [];
    for (let position = 12; position + 8 <= bytes.length; ) {
      const type = ascii(bytes, position, 4);
      const len =
        bytes[position + 4] |
        (bytes[position + 5] << 8) |
        (bytes[position + 6] << 16) |
        (bytes[position + 7] << 24);
      if (type === 'ANMF') {
        const fields = bytes.subarray(position + 8, position + 8 + len);
        const width = readUint24(fields, 6) + 1;
        const height = readUint24(fields, 9) + 1;
        const inner = fields.subarray(16);
        const hasAlpha = ascii(inner, 0, 4) === 'ALPH';
        let body = inner;
        if (hasAlpha) {
          const vp8x = new Uint8Array(18);
          vp8x.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x10]);
          vp8x.set(
            [
              (width - 1) & 255,
              ((width - 1) >> 8) & 255,
              (width - 1) >> 16,
              (height - 1) & 255,
              ((height - 1) >> 8) & 255,
              (height - 1) >> 16,
            ],
            12,
          );
          body = new Uint8Array(vp8x.length + inner.length);
          body.set(vp8x);
          body.set(inner, vp8x.length);
        }
        const riff = new Uint8Array(12);
        riff.set([0x52, 0x49, 0x46, 0x46]);
        new DataView(riff.buffer).setUint32(4, 4 + body.length, true);
        riff.set([0x57, 0x45, 0x42, 0x50], 8);
        frames.push({
          x: readUint24(fields, 0) * 2,
          y: readUint24(fields, 3) * 2,
          width,
          height,
          dispose: fields[15] & 1,
          blend: fields[15] & 2 ? 0 : 1,
          image: new Blob([riff, body], { type: 'image/webp' }),
        });
      }
      position += 8 + len + (len & 1);
    }
    return frames.length > 1 ? frames : null;
  }

  // Draws the frames on top of each other the way a browser would, then checks what you'd see
  async function repackagedLooksExplicit(bytes, kind, isExplicit) {
    let width;
    let height;
    let frames;
    if (kind === 'image/png') {
      width = readUint32(bytes, 16);
      height = readUint32(bytes, 20);
      frames = apngFrames(bytes);
    } else {
      if (ascii(bytes, 12, 4) !== 'VP8X' || !(bytes[20] & 0x02)) return null;
      width = readUint24(bytes, 24) + 1;
      height = readUint24(bytes, 27) + 1;
      frames = webpFrames(bytes);
    }
    if (!frames || frames.length < 2) return null;
    if (width * height > GIF_MAX_PIXELS) {
      throw new Error('animation too large to read frame by frame');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const total = Math.min(frames.length, GIF_MAX_CHECKED);
    const step = frames.length / total;
    let nextChecked = 0;
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      if (i === 0 && frame.dispose === 2) frame.dispose = 1;
      const before = frame.dispose === 2 ? ctx.getImageData(0, 0, width, height) : null;
      const picture = await createImageBitmap(frame.image);
      if (frame.blend === 0) ctx.clearRect(frame.x, frame.y, frame.width, frame.height);
      ctx.drawImage(picture, frame.x, frame.y);
      picture.close();
      if (i >= Math.floor(nextChecked)) {
        nextChecked += step;
        if (await isExplicit(canvas)) return true;
      }
      if (frame.dispose === 1) ctx.clearRect(frame.x, frame.y, frame.width, frame.height);
      else if (before) ctx.putImageData(before, 0, 0);
    }
    return false;
  }

  const GIF_MAX_CHECKED = 500;
  const GIF_MAX_PIXELS = 40_000_000;

  async function gifLooksExplicit(bytes, isExplicit) {
    const gif = parseGif(bytes);
    const { width, height, frames } = gif;
    if (!frames.length) throw new Error('no frames');
    if (width * height > GIF_MAX_PIXELS) throw new Error('GIF too large to read frame by frame');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const screen = new ImageData(width, height);
    const pixels = screen.data;
    const total = Math.min(frames.length, GIF_MAX_CHECKED);
    const step = frames.length / total;
    let nextChecked = 0;
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      const before = frame.disposal === 3 ? pixels.slice() : null;
      const indices = gifLzw(bytes, frame.dataStart, frame.minCodeSize, frame.width * frame.height);
      const rows = frame.interlaced ? gifInterlacedRows(frame.height) : null;
      const table = frame.table;
      for (let row = 0; row < frame.height; row++) {
        const y = frame.y + (rows ? rows[row] : row);
        if (y >= height) continue;
        for (let col = 0; col < frame.width; col++) {
          const x = frame.x + col;
          if (x >= width) break;
          const colourIndex = indices[row * frame.width + col];
          if (colourIndex === frame.transparent || !table || colourIndex * 3 + 2 >= table.length)
            continue;
          const target = (y * width + x) * 4;
          pixels[target] = table[colourIndex * 3];
          pixels[target + 1] = table[colourIndex * 3 + 1];
          pixels[target + 2] = table[colourIndex * 3 + 2];
          pixels[target + 3] = 255;
        }
      }
      if (i >= Math.floor(nextChecked)) {
        nextChecked += step;
        ctx.putImageData(screen, 0, 0);
        if (await isExplicit(canvas)) return true;
      }
      if (frame.disposal === 2) {
        for (let y = frame.y; y < Math.min(height, frame.y + frame.height); y++) {
          pixels.fill(
            0,
            (y * width + frame.x) * 4,
            (y * width + Math.min(width, frame.x + frame.width)) * 4,
          );
        }
      } else if (before) {
        pixels.set(before);
      }
    }
    return false;
  }

  // The GIF format is described in https://www.w3.org/Graphics/GIF/spec-gif89a.txt
  function parseGif(bytes) {
    const u16 = (offset) => bytes[offset] | (bytes[offset + 1] << 8);
    if (!/^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6))))
      throw new Error('not a GIF');
    const skipBlocks = (from) => {
      while (from < bytes.length && bytes[from] !== 0) from += bytes[from] + 1;
      return from + 1;
    };
    const width = u16(6);
    const height = u16(8);
    let position = 13;
    let globalTable = null;
    if (bytes[10] & 0x80) {
      const length = 3 * (1 << ((bytes[10] & 7) + 1));
      globalTable = bytes.subarray(position, position + length);
      position += length;
    }
    const frames = [];
    let control = { disposal: 0, transparent: -1 };
    while (position < bytes.length) {
      const block = bytes[position++];
      if (block === 0x3b) break;
      if (block === 0x21) {
        const label = bytes[position++];
        if (label === 0xf9 && bytes[position] >= 4) {
          control = {
            disposal: (bytes[position + 1] >> 2) & 7,
            transparent: bytes[position + 1] & 1 ? bytes[position + 4] : -1,
          };
        }
        position = skipBlocks(position);
      } else if (block === 0x2c) {
        const flags = bytes[position + 8];
        const frame = {
          x: u16(position),
          y: u16(position + 2),
          width: u16(position + 4),
          height: u16(position + 6),
          interlaced: !!(flags & 0x40),
          table: globalTable,
          ...control,
        };
        position += 9;
        if (flags & 0x80) {
          const length = 3 * (1 << ((flags & 7) + 1));
          frame.table = bytes.subarray(position, position + length);
          position += length;
        }
        frame.minCodeSize = bytes[position++];
        frame.dataStart = position;
        position = skipBlocks(position);
        if (frame.width && frame.height) frames.push(frame);
        control = { disposal: 0, transparent: -1 };
      } else {
        break;
      }
    }
    return { width, height, frames };
  }

  // Unpacks the pixels of one frame
  function gifLzw(bytes, start, minCodeSize, count) {
    const out = new Uint8Array(count);
    const clear = 1 << minCodeSize;
    const end = clear + 1;
    const prefix = new Int16Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4097);
    for (let i = 0; i < clear; i++) suffix[i] = i;
    let size = minCodeSize + 1;
    let next = end + 1;
    let prev = -1;
    let first = 0;
    let buffer = 0;
    let bitCount = 0;
    let written = 0;
    let position = start;
    let left = 0;
    while (written < count) {
      while (bitCount < size) {
        if (left === 0) {
          left = bytes[position++];
          if (!left || position >= bytes.length) return out;
        }
        buffer |= bytes[position++] << bitCount;
        bitCount += 8;
        left--;
      }
      const code = buffer & ((1 << size) - 1);
      buffer >>>= size;
      bitCount -= size;
      if (code === clear) {
        size = minCodeSize + 1;
        next = end + 1;
        prev = -1;
        continue;
      }
      if (code === end) break;
      if (prev === -1) {
        if (code >= clear) return out;
        out[written++] = code;
        prev = code;
        first = code;
        continue;
      }
      let stackSize = 0;
      let entry = code;
      if (code >= next) {
        stack[stackSize++] = first;
        entry = prev;
      }
      while (entry > end) {
        stack[stackSize++] = suffix[entry];
        entry = prefix[entry];
      }
      first = entry;
      stack[stackSize++] = entry;
      while (stackSize && written < count) out[written++] = stack[--stackSize];
      if (next < 4096) {
        prefix[next] = prev;
        suffix[next] = first;
        next++;
        if (next === 1 << size && size < 12) size++;
      }
      prev = code;
    }
    return out;
  }

  function gifInterlacedRows(height) {
    const rows = [];
    for (const [startRow, step] of [
      [0, 8],
      [4, 8],
      [2, 4],
      [1, 2],
    ]) {
      for (let y = startRow; y < height; y += step) rows.push(y);
    }
    return rows;
  }

  const LINK_ENDINGS =
    'com|net|org|edu|gov|mil|int|io|co|uk|ac|me|tv|fm|am|info|biz|xyz|app|dev|ai|gg|ly|to|cc|us|ca|de|fr|es|it|nl|ru|jp|cn|kr|br|mx|ar|za|tr|ua|in|au|eu|pl|se|no|dk|fi|ch|be|at|ie|nz|sg|hk|tw|tk|ml|ga|cf|ws|su|nu|is|sh|club|live|site|online|website|vip|top|pro|cam|tube|video|fun|link|page|store|shop|blog|news|wiki|art|one|lol|wtf|tech|cloud|space|world|today|media|chat|dating|girls|love|hot|red|pink';
  const linkPattern = (endings) =>
    new RegExp(
      String.raw`(?:https?:\/\/|www\.)[^\s<>"'()]+|\b[a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,63}){0,10}\.(?:${endings})\b(?:\/[^\s<>"'()]*)?`,
      'gi',
    );
  const LINK_PATTERN = linkPattern(LINK_ENDINGS);

  const ANY_LINK_PATTERN = linkPattern('[a-z]{2,24}');
  // Digits and signs used in place of letters
  const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

  // The word lists are stored as hashes, so the page doesn't have to spell them out
  function wordHash(text) {
    let low = 0xdeadbeef ^ 0x5b0a2d;
    let high = 0x41c6ce57 ^ 0x5b0a2d;
    for (let i = 0; i < text.length; i++) {
      const char = text.charCodeAt(i);
      low = Math.imul(low ^ char, 2654435761);
      high = Math.imul(high ^ char, 1597334677);
    }
    low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
    high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
    return (4294967296 * (2097151 & high) + (low >>> 0)).toString(36);
  }

  const PART_HASHES = [
    '4:fkbl0cgmtj', '3:1ibqemb65rv', '6:gm31qw46nb', '4:813zb46pmt', '6:1x84lwmj9ab',
    '4:21sgkr1vh28', '8:apglfhqv2d', '7:17qzyapheow', '7:yhktr6hj8', '9:xtw2v07czu',
    '8:izozr2dl6i', '8:yqew7651r7', '6:2dw0q4yvhjn', '10:h755tvlgij', '9:1y0wv82jwwr',
    '9:yld5onzwgz', '10:trm3t8szal', '7:2aj1jlrj0ny', '10:vfegukg3qw', '6:15knh44obot',
    '7:o0ngj3hqsz', '7:17cbhxqgzh4', '7:141w7ajbqhu', '10:23wimntsy09', '7:1p95nnnwk00',
    '5:2qnf0omqx7', '7:im3aidjmzp', '7:6x2jepejlm', '7:h7lttq866h', '8:cfqt2s85ee',
    '8:27x5rvjptuz', '7:12isam4uni2', '7:3eqewcgse0', '7:46uxeboq1v', '6:2ew811pltxc',
    '10:25wd74tlwwp', '7:ixsp7on44d', '9:uxiob7088t', '7:nb0kq9c766', '7:cqhbcv6opy',
    '8:vvhe73ecgp', '6:20gla8b7xrn', '7:11bttoud27w', '6:cudw49g4th', '7:22hir945weo',
    '6:m5eku3kc09', '7:6oowl6zqvm', '7:146gs6lx335', '7:25rpfpbj9df', '6:1489tctl6u9',
    '7:1s3xrhvh1t5', '9:1oar3r10kly',
  ];
  const WORD_HASHES = [
    '1tnluuayn1y', 'gvsemx6tp5', '12f37f1kpeu', 'pu0id7j3lf', 'svk0e1gf49', '1cb1jap9e7k',
    'pmhs3qnh75', '14hmcvb825z', '23kpskz8405', '1qnr1hfalg8', 'w3lbuberr1', '1k606yspnmy',
    'ucl4l9z7se', 'gxfgo3vuyq', 'zaxysr02vq', 'wason1jgpk', 'tvm9d7906', '25k1l8dsol4',
    '22j3dfvr3p7', '1trqqlgxwvn', '24opu43cuyi', '1nhki5glnfs', 'e97j58dqp8', '5hkaarrqb3',
    '135c3a0kkbs', '1k39tk7ng4j', '2863z8qe0i0', 'syivwpnk49', 'wqwfygq4s7', '19rdf1jhz1x',
    '8cnthmc6h1', '75imrgra44', '1rgg4d3qb13', '1w1djtngsx1', '1hk3i1rkads', '1jhrc2bhciq',
    'qv6jkoyjk7', 'il4gvtf3po', '2bzzybm7skx', '10tjs21qh3o', '7sl3toh186', '1iqj5au7kk6',
    '2diqt3aj2h0', '1m0akc1ldvp', '1f410a3vgqr', '25mbkixo3ey', '1pog21dxqu', 'pj5oteeo5a',
    '19wd743hak1', 'oyai8xgfbf', '1yrq3cdo33p', '5erx7jqox5', '5zg54jr1zt', '1g7fz9dwp1k',
    '16uq7b546md', '25vs1yzz8fl', '1ibqemb65rv', '2djg3jdrtly', 'gm31qw46nb', '813zb46pmt',
    '8ny91jqgyr', 'm3s34pd5f1', 'gqcgnqj6py', '1p7e8lg16p1', '92gp6a63tm', '19n6dba5xqd',
    '42hnqpys4d', 'kplvijxca5', '1l6zpy0fwk', '1yd6vx04qov', 'dvc788ky4i', '1t7e9my99rb',
  ];

  const PART_SET = new Set(PART_HASHES.map((part) => part.split(':')[1]));
  const PART_LENGTHS = [...new Set(PART_HASHES.map((part) => Number(part.split(':')[0])))];
  const WORD_SET = new Set(WORD_HASHES);

  function hasExplicitPart(text) {
    for (const len of PART_LENGTHS) {
      for (let i = 0; i + len <= text.length; i++) {
        if (PART_SET.has(wordHash(text.slice(i, i + len)))) return true;
      }
    }
    return false;
  }

  function findLinks(text, anyEnding = false) {
    const links = [];
    for (const match of String(text || '').matchAll(anyEnding ? ANY_LINK_PATTERN : LINK_PATTERN)) {
      const raw = match[0].replace(/[.,;:!?]+$/, '');
      if (!raw) continue;
      if (!anyEnding && raw.includes('@')) continue;
      const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      links.push({ start: match.index, end: match.index + raw.length, text: raw, href });
    }
    return links;
  }

  function linkIsExplicit(address, wholeWords) {
    const bare = address
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '');
    const plain = bare.replace(/[01345 7@$]/g, (char) => LEET[char] || char);
    if (hasExplicitPart(bare) || hasExplicitPart(plain)) return true;
    return wholeWords && plain.split(/[^a-z0-9]+/).some((word) => WORD_SET.has(wordHash(word)));
  }

  // Letters from other alphabets that look like ours
  const LOOKALIKES = {
    'а': 'a',
    'в': 'b',
    'с': 'c',
    'ԁ': 'd',
    'е': 'e',
    'ё': 'e',
    'һ': 'h',
    'н': 'h',
    'і': 'i',
    'ї': 'i',
    'ј': 'j',
    'к': 'k',
    'м': 'm',
    'п': 'n',
    'о': 'o',
    'р': 'p',
    'ԛ': 'q',
    'г': 'r',
    'ѕ': 's',
    'т': 't',
    'у': 'y',
    'ү': 'y',
    'х': 'x',
    'ԝ': 'w',
    'α': 'a',
    'β': 'b',
    'ε': 'e',
    'η': 'n',
    'ι': 'i',
    'κ': 'k',
    'ν': 'v',
    'ο': 'o',
    'ρ': 'p',
    'τ': 't',
    'υ': 'u',
    'χ': 'x',
    'ω': 'w',
    'ɡ': 'g',
    'ı': 'i',
    'ł': 'l',
    'ø': 'o',
    'ß': 'ss',
  };
  const LOOKALIKE_PATTERN = new RegExp(`[${Object.keys(LOOKALIKES).join('')}]`, 'g');
  const KNOWN_ENDING = new RegExp(String.raw`\s*,\s*(?=(?:${LINK_ENDINGS})\b)`, 'gi');

  function normalise(text) {
    let clean = String(text || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(
        /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,
        '',
      )
      .replace(LOOKALIKE_PATTERN, (char) => LOOKALIKES[char]);
    clean = clean.replace(/%[0-9a-f]{2}/gi, (escape) => {
      const char = String.fromCharCode(parseInt(escape.slice(1), 16));
      return /[\x21-\x7e]/.test(char) ? char.toLowerCase() : ' ';
    });
    return clean.replace(/\\/g, '/').replace(KNOWN_ENDING, '.');
  }

  function isSpace(text, index) {
    const charCode = text.charCodeAt(index);
    if (charCode === 32 || (charCode >= 9 && charCode <= 13)) return true;
    return charCode > 127 && /\s/.test(text[index]);
  }

  function isWordChar(charCode) {
    return (
      (charCode >= 97 && charCode <= 122) || (charCode >= 48 && charCode <= 57) || charCode === 45
    );
  }

  // Catches an address with a space in the middle
  function splitLink(text, links) {
    for (const link of links) {
      let end = link.start;
      while (end > 0 && isSpace(text, end - 1)) end--;
      if (end === link.start) continue;
      let start = end;
      while (start > 0 && isWordChar(text.charCodeAt(start - 1))) start--;
      if (start === end || (start > 0 && !isSpace(text, start - 1))) continue;
      const joined =
        text.slice(start, end) + link.text.replace(/^https?:\/\//, '').replace(/^www\./, '');
      if (linkIsExplicit(joined, false)) return joined;
    }
    return null;
  }

  function explicitLink(text) {
    const clean = normalise(text);
    const links = findLinks(clean, true);
    for (const link of links) if (linkIsExplicit(link.text, true)) return link.text;
    const split = splitLink(clean, links);
    if (split) return split;

    // Undo the usual disguises, such as "site dot com", hxxp and s p a c e d letters
    const undone = clean
      .replace(/\s*[[({]\s*(?:\.|dot)\s*[\])}]\s*/g, '.')
      .replace(/\s+dot\s+/g, '.')
      .replace(/\s*[[({]\s*:\s*[\])}]\s*/g, ':')
      .replace(/hxxp/g, 'http')
      .replace(/\s*([.:/])\s*/g, '$1')
      .split(/\s+/)
      .reduce((out, word) => {
        const spaced = word.split(/[.:/]+/).every((part) => part.length <= 1);
        const last = out[out.length - 1];
        if (spaced && last && last.spaced) last.text += word;
        else out.push({ text: word, spaced });
        return out;
      }, [])
      .map((word) => word.text)
      .join(' ');
    const disguised = findLinks(undone, true);
    for (const link of disguised) if (linkIsExplicit(link.text, false)) return link.text;
    return splitLink(undone, disguised);
  }

  // Takes the explicit links out of a text and leaves the rest
  function withoutExplicitLinks(text) {
    if (!explicitLink(text)) return { text, removed: false };
    const parts = String(text).split(/(\s+)/);
    const join = (from, until) => parts.slice(from, until + 1).join('');
    for (let i = 0; i < parts.length; i += 2) if (parts[i] && explicitLink(parts[i])) parts[i] = '';
    for (let guard = 0; guard < 50 && explicitLink(parts.join('')); guard++) {
      let end = -1;
      for (let candidate = 0; candidate < parts.length; candidate += 2) {
        if (explicitLink(join(0, candidate))) {
          end = candidate;
          break;
        }
      }
      if (end < 0) break;
      let start = end;
      while (start > 0 && !explicitLink(join(start, end))) start -= 2;
      const spaced = (index) =>
        parts[index] && parts[index].split(/[.:/]+/).every((piece) => piece.length <= 1);
      if (spaced(start)) while (start > 1 && spaced(start - 2)) start -= 2;
      if (spaced(end)) while (end + 2 < parts.length && spaced(end + 2)) end += 2;
      for (let index = start; index <= end; index++) parts[index] = index % 2 ? ' ' : '';
    }
    const out = parts
      .join('')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
    return { text: out && !explicitLink(out) ? out : '', removed: true };
  }

  return {
    check,
    prepare: () => {
      loadImageModel().catch(() => {});
    },
    isVideo,
    withoutExplicitLinks,
    wordHash,
    findLinks,
    explicitLink,
    threshold: EXPLICIT_THRESHOLD,
    classes: EXPLICIT_CLASSES,
    model: MODEL_NAME,
  };
})();

// Made by madebyazan. MIT licence, see LICENSE.
