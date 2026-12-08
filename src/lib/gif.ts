/**
 * A small animated-GIF decoder. Canvas `drawImage` of an animated <img> draws
 * only the first frame in some browsers (the spec even asks for that), so the
 * "Bild & Video" effect decodes GIFs itself and picks the frame by time.
 */

export interface GifFrame {
  image: CanvasImageSource;
  /** how long the frame stays, in seconds */
  delay: number;
}

export interface Gif {
  width: number;
  height: number;
  frames: GifFrame[];
  /** total length in seconds */
  duration: number;
}

/** Larger GIFs are scaled down so all frames together stay below this many pixels. */
const PIXEL_BUDGET = 40_000_000;
const MAX_SIDE = 720;
const MAX_FRAMES = 400;

export async function decodeGif(buf: ArrayBuffer): Promise<Gif> {
  const d = new Uint8Array(buf);
  const sig = String.fromCharCode(...d.subarray(0, 6));
  if (sig !== "GIF87a" && sig !== "GIF89a") throw new Error("not a gif");
  const u16 = (i: number) => d[i] | (d[i + 1] << 8);
  const W = u16(6);
  const H = u16(8);
  if (!W || !H) throw new Error("empty gif");
  const lsd = d[10];
  let pos = 13;
  let gct: Uint8Array | null = null;
  if (lsd & 0x80) {
    const n = 3 * (1 << ((lsd & 7) + 1));
    gct = d.subarray(pos, pos + n);
    pos += n;
  }

  /** Concatenate data sub-blocks starting at `pos`; returns the data and the position after the terminator. */
  const subBlocks = (p: number): [Uint8Array, number] => {
    let len = 0;
    for (let q = p; q < d.length && d[q]; q += d[q] + 1) len += d[q];
    const out = new Uint8Array(len);
    let o = 0;
    while (p < d.length && d[p]) {
      out.set(d.subarray(p + 1, p + 1 + d[p]), o);
      o += d[p];
      p += d[p] + 1;
    }
    return [out, p + 1];
  };

  // first pass: count frames to choose the scale
  const raw: {
    x: number;
    y: number;
    w: number;
    h: number;
    idx: Uint8Array;
    pal: Uint8Array;
    transparent: number;
    disposal: number;
    delay: number;
  }[] = [];
  let transparent = -1;
  let disposal = 0;
  let delay = 0;
  while (pos < d.length && raw.length < MAX_FRAMES) {
    const b = d[pos++];
    if (b === 0x3b) break; // trailer
    if (b === 0x21) {
      const label = d[pos++];
      if (label === 0xf9 && d[pos] >= 4) {
        const packed = d[pos + 1];
        disposal = (packed >> 2) & 7;
        delay = u16(pos + 2);
        transparent = packed & 1 ? d[pos + 4] : -1;
      }
      pos = subBlocks(pos)[1];
      continue;
    }
    if (b !== 0x2c) break; // broken file: keep what we have
    const x = u16(pos);
    const y = u16(pos + 2);
    const w = u16(pos + 4);
    const h = u16(pos + 6);
    const packed = d[pos + 8];
    pos += 9;
    let pal = gct;
    if (packed & 0x80) {
      const n = 3 * (1 << ((packed & 7) + 1));
      pal = d.subarray(pos, pos + n);
      pos += n;
    }
    const minCode = d[pos++];
    const [data, next] = subBlocks(pos);
    pos = next;
    let idx = lzw(minCode, data, w * h);
    if (packed & 0x40) idx = deinterlace(idx, w, h);
    raw.push({ x, y, w, h, idx, pal: pal ?? new Uint8Array(768), transparent, disposal, delay });
    transparent = -1;
    disposal = 0;
    delay = 0;
  }
  if (!raw.length) throw new Error("no frames");

  const scale = Math.min(1, MAX_SIDE / Math.max(W, H), Math.sqrt(PIXEL_BUDGET / (W * H * raw.length)));
  const sw = Math.max(1, Math.round(W * scale));
  const sh = Math.max(1, Math.round(H * scale));
  const full = document.createElement("canvas");
  full.width = W;
  full.height = H;
  const fctx = full.getContext("2d")!;
  const pixels = new Uint8ClampedArray(W * H * 4);
  const frames: GifFrame[] = [];
  for (const f of raw) {
    const saved = f.disposal === 3 ? pixels.slice() : null;
    for (let row = 0; row < f.h; row++) {
      const py = f.y + row;
      if (py >= H) break;
      for (let col = 0; col < f.w; col++) {
        const px = f.x + col;
        if (px >= W) break;
        const c = f.idx[row * f.w + col];
        if (c === f.transparent) continue;
        const o = (py * W + px) * 4;
        pixels[o] = f.pal[c * 3];
        pixels[o + 1] = f.pal[c * 3 + 1];
        pixels[o + 2] = f.pal[c * 3 + 2];
        pixels[o + 3] = 255;
      }
    }
    fctx.putImageData(new ImageData(pixels, W, H), 0, 0);
    let image: CanvasImageSource;
    if (scale === 1) {
      image = await createImageBitmap(full);
    } else {
      const small = document.createElement("canvas");
      small.width = sw;
      small.height = sh;
      small.getContext("2d")!.drawImage(full, 0, 0, sw, sh);
      image = await createImageBitmap(small);
    }
    // like browsers: 0 or 10 ms means "as fast as sensible" = 100 ms
    frames.push({ image, delay: f.delay <= 1 ? 0.1 : f.delay / 100 });
    if (f.disposal === 2) {
      for (let row = f.y; row < Math.min(H, f.y + f.h); row++) {
        pixels.fill(0, (row * W + f.x) * 4, (row * W + Math.min(W, f.x + f.w)) * 4);
      }
    } else if (saved) {
      pixels.set(saved);
    }
  }
  return { width: sw, height: sh, frames, duration: frames.reduce((s, f) => s + f.delay, 0) };
}

/** The frame shown `t` seconds after the start (looping). */
export function gifFrame(g: Gif, t: number): CanvasImageSource {
  if (g.frames.length === 1 || g.duration <= 0) return g.frames[0].image;
  let rest = ((t % g.duration) + g.duration) % g.duration;
  for (const f of g.frames) {
    if (rest < f.delay) return f.image;
    rest -= f.delay;
  }
  return g.frames[g.frames.length - 1].image;
}

function lzw(minSize: number, data: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count);
  if (minSize < 2 || minSize > 11) return out;
  const clear = 1 << minSize;
  const eoi = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) suffix[i] = i;
  let size = minSize + 1;
  let mask = (1 << size) - 1;
  let next = eoi + 1;
  let old = -1;
  let first = 0;
  let bits = 0;
  let datum = 0;
  let p = 0;
  let op = 0;
  while (op < count) {
    while (bits < size) {
      if (p >= data.length) return out;
      datum |= data[p++] << bits;
      bits += 8;
    }
    let code = datum & mask;
    datum >>>= size;
    bits -= size;
    if (code === clear) {
      size = minSize + 1;
      mask = (1 << size) - 1;
      next = eoi + 1;
      old = -1;
      continue;
    }
    if (code === eoi) break;
    if (old === -1) {
      if (code >= clear) continue; // broken stream
      out[op++] = suffix[code];
      old = first = code;
      continue;
    }
    const inCode = code;
    let sp = 0;
    if (code >= next) {
      stack[sp++] = first;
      code = old;
    }
    while (code > eoi && sp < 4096) {
      stack[sp++] = suffix[code];
      code = prefix[code];
    }
    first = suffix[code];
    stack[sp++] = first;
    if (next < 4096) {
      prefix[next] = old;
      suffix[next] = first;
      next++;
      if ((next & mask) === 0 && next < 4096) {
        size++;
        mask = (1 << size) - 1;
      }
    }
    old = inCode;
    while (sp > 0 && op < count) out[op++] = stack[--sp];
  }
  return out;
}

/** Interlaced GIFs store rows 0, 8, 16, … then 4, 12, … then 2, 6, … then 1, 3, … */
function deinterlace(idx: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(idx.length);
  let src = 0;
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ]) {
    for (let row = start; row < h; row += step) {
      out.set(idx.subarray(src * w, (src + 1) * w), row * w);
      src++;
    }
  }
  return out;
}
