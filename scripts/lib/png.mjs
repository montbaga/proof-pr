import { inflateSync, deflateSync } from 'node:zlib';

// Just enough PNG to compare two screenshots and draw the difference. No packages needed.

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Decode an 8-bit RGB or RGBA PNG (what browsers write) into RGBA pixels. */
export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG file.');
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  const idat = [];
  for (let pos = 8; pos < buf.length; ) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (kind === 'IDAT') {
      idat.push(data);
    } else if (kind === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace !== 0) {
    throw new Error('Only 8-bit RGB or RGBA PNG pictures without interlacing can be compared.');
  }
  const channels = type === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[out + x - channels] : 0;
      const up = y > 0 ? pixels[out - stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[out - stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += left;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (left + up) >> 1;
      else if (filter === 4) v += paeth(left, up, upLeft);
      pixels[out + x] = v & 0xff;
    }
  }
  if (channels === 4) return { width, height, data: pixels };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
    rgba[j] = pixels[i];
    rgba[j + 1] = pixels[i + 1];
    rgba[j + 2] = pixels[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, data: rgba };
}

function chunk(kind, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(kind, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

export function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Keep only rows top..bottom (inclusive) of a picture. */
export function cropRows(buf, top, bottom) {
  const img = decodePng(buf);
  const from = Math.max(0, Math.min(top, img.height - 1));
  const to = Math.max(from, Math.min(bottom, img.height - 1));
  const stride = img.width * 4;
  return encodePng({
    width: img.width,
    height: to - from + 1,
    data: img.data.subarray(from * stride, (to + 1) * stride),
  });
}

export const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

function mergeBoxes(boxes) {
  const out = [...boxes];
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        if (a.x <= b.right && b.x <= a.right && a.y <= b.bottom && b.y <= a.bottom) {
          out[i] = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
          out.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
  return out;
}

/**
 * Group changed pixels into boxes: changes close together (a word, a line, a button) become one box.
 * Works on a grid of small cells, so it stays fast on tall pages.
 */
export function changeBoxes(mask, width, height, { cell = 8, gap = 2, pad = 6, max = 30 } = {}) {
  const cw = Math.ceil(width / cell);
  const chh = Math.ceil(height / cell);
  const hit = new Uint8Array(cw * chh);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const cy = ((y / cell) | 0) * cw;
    for (let x = 0; x < width; x++) if (mask[row + x]) hit[cy + ((x / cell) | 0)] = 1;
  }
  for (let g = gap; ; g *= 2) {
    const seen = new Uint8Array(cw * chh);
    const boxes = [];
    for (let start = 0; start < hit.length; start++) {
      if (!hit[start] || seen[start]) continue;
      // Every changed cell within g cells of another belongs to the same box.
      const stack = [start];
      seen[start] = 1;
      let x0 = cw;
      let y0 = chh;
      let x1 = -1;
      let y1 = -1;
      while (stack.length) {
        const c = stack.pop();
        const cx = c % cw;
        const cy = (c / cw) | 0;
        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
        for (let dy = -g; dy <= g; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= chh) continue;
          for (let dx = -g; dx <= g; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= cw) continue;
            const n = ny * cw + nx;
            if (hit[n] && !seen[n]) {
              seen[n] = 1;
              stack.push(n);
            }
          }
        }
      }
      boxes.push({
        x: Math.max(0, x0 * cell - pad),
        y: Math.max(0, y0 * cell - pad),
        right: Math.min(width - 1, (x1 + 1) * cell - 1 + pad),
        bottom: Math.min(height - 1, (y1 + 1) * cell - 1 + pad),
      });
    }
    const merged = pad > 0 ? mergeBoxes(boxes) : boxes;
    if (merged.length <= max || g > Math.max(cw, chh)) return merged;
  }
}

/** Draw a box outline: 3 pixels of bright red with a thin white edge, readable on dark and light pages. */
function drawBox(data, width, height, box) {
  const paint = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  };
  for (let t = 0; t < 4; t++) {
    const [r, g, b] = t === 3 ? [255, 255, 255] : [235, 28, 64];
    const x0 = box.x - t;
    const y0 = box.y - t;
    const x1 = box.right + t;
    const y1 = box.bottom + t;
    for (let x = x0; x <= x1; x++) {
      paint(x, y0, r, g, b);
      paint(x, y1, r, g, b);
    }
    for (let y = y0; y <= y1; y++) {
      paint(x0, y, r, g, b);
      paint(x1, y, r, g, b);
    }
  }
}

/**
 * Compare two pictures. The difference picture is the new picture in full colour,
 * with red boxes around every area that changed.
 */
/** Does this area of the new picture match the old picture moved by d pixels? (A few stray pixels are allowed.) */
function matchesAt(area, d, same, ignore, width, { step = 3, allowed = 0.02 } = {}) {
  let samples = 0;
  for (let y = area.y; y <= area.bottom; y += step) for (let x = area.x; x <= area.right; x += step) samples++;
  const limit = Math.floor(samples * allowed);
  let misses = 0;
  for (let y = area.y; y <= area.bottom; y += step) {
    for (let x = area.x; x <= area.right; x += step) {
      if (ignore[y * width + x] || same(x, y - d, x, y)) continue;
      if (++misses > limit) return false;
    }
  }
  return true;
}

/**
 * Content can move by different amounts in different places (things added in two spots). Each changed area is
 * tested in thin strips: a strip that appears in the old picture somewhere above or below only moved, and is
 * not boxed. Moves found once are tried first on the next strips, so long pages stay fast.
 */
function clearMoved(mask, width, height, same, ignore, { strip = 16, maxShift = 800, searches = 60 } = {}) {
  const known = [];
  let searched = 0;
  let moved = 0;
  for (const box of changeBoxes(mask, width, height, { pad: 0 })) {
    let touched = false;
    for (let y0 = box.y; y0 <= box.bottom; y0 += strip) {
      const area = { x: box.x, right: box.right, y: y0, bottom: Math.min(box.bottom, y0 + strip - 1) };
      let d = known.find((k) => matchesAt(area, k, same, ignore, width));
      if (d === undefined && searched < searches) {
        searched++;
        for (let k = 1; k <= maxShift * 2 && d === undefined; k++) {
          const offset = k % 2 ? (k + 1) / 2 : -k / 2;
          if (matchesAt(area, offset, same, ignore, width)) d = offset;
        }
        if (d !== undefined) known.push(d);
      }
      if (d === undefined) continue;
      touched = true;
      for (let y = area.y; y <= area.bottom; y++) mask.fill(0, y * width + area.x, y * width + area.right + 1);
    }
    if (touched) moved++;
  }
  return moved;
}

export function comparePng(beforeBuf, afterBuf, { threshold = 32, afterAgain = null } = {}) {
  const a = decodePng(beforeBuf);
  const b = decodePng(afterBuf);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const out = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(width * height);
  const same = (ax, ay, bx, by) => {
    if (ax >= a.width || ay < 0 || ay >= a.height || bx >= b.width || by >= b.height) return false;
    const ia = (ay * a.width + ax) * 4;
    const ib = (by * b.width + bx) * 4;
    return (
      Math.max(Math.abs(a.data[ia] - b.data[ib]), Math.abs(a.data[ia + 1] - b.data[ib + 1]), Math.abs(a.data[ia + 2] - b.data[ib + 2])) <= threshold
    );
  };

  // Parts that differ between two pictures of the same new page change on every load (live timings, clocks,
  // random examples). They say nothing about the pull request, so they are never boxed.
  const unstable = new Uint8Array(width * height);
  let unstableCount = 0;
  if (afterAgain) {
    const c = decodePng(afterAgain);
    const nearX = 24;
    const nearY = 6;
    for (let y = 0; y < Math.min(b.height, c.height); y++) {
      for (let x = 0; x < Math.min(b.width, c.width); x++) {
        const ib = (y * b.width + x) * 4;
        const ic = (y * c.width + x) * 4;
        const differs =
          Math.max(Math.abs(b.data[ib] - c.data[ic]), Math.abs(b.data[ib + 1] - c.data[ic + 1]), Math.abs(b.data[ib + 2] - c.data[ic + 2])) > threshold;
        if (!differs) continue;
        unstableCount++;
        for (let yy = Math.max(0, y - nearY); yy <= Math.min(height - 1, y + nearY); yy++) {
          unstable.fill(1, yy * width + Math.max(0, x - nearX), yy * width + Math.min(width, x + nearX + 1));
        }
      }
    }
  }

  // When something was added or removed, everything under it moves. Moved is not changed:
  // a pixel that matches the old picture shifted by the change in page height counts as unchanged.
  const shift = b.height - a.height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (unstable[y * width + x]) continue;
      if (same(x, y, x, y)) continue;
      if (shift !== 0 && same(x, y - shift, x, y)) continue;
      // A shorter new page: the old page's last rows moved up to the new page's last rows.
      if (shift < 0 && y >= b.height && same(x, y, x, y + shift)) continue;
      mask[y * width + x] = 1;
    }
  }
  const moved = clearMoved(mask, width, height, same, unstable);
  let changed = 0;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const inB = x < b.width && y < b.height;
      const ib = (y * b.width + x) * 4;
      if (mask[y * width + x]) {
        changed++;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
      if (inB) {
        out[o] = b.data[ib];
        out[o + 1] = b.data[ib + 1];
        out[o + 2] = b.data[ib + 2];
      } else {
        out[o] = 128;
        out[o + 1] = 128;
        out[o + 2] = 128;
      }
      out[o + 3] = 255;
    }
  }
  const boxes = changed ? changeBoxes(mask, width, height) : [];
  for (const box of boxes) drawBox(out, width, height, box);
  return {
    width,
    height,
    changed,
    percent: (changed / (width * height)) * 100,
    rows: bottom >= 0 ? { top, bottom } : null,
    boxes,
    moved,
    unstable: unstableCount > 0,
    sizeChanged: a.width !== b.width || a.height !== b.height,
    png: encodePng({ width, height, data: out }),
  };
}
