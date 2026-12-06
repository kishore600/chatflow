// Dependency-free icon generator: draws the ChatFlow mark with signed-distance shapes,
// supersamples for anti-aliasing and encodes PNGs with node:zlib.
//
//   node scripts/make-icons.mjs
//
// Outputs (apps/desktop/resources/):
//   icon.png                         1024×1024 app icon (electron-builder converts to .icns/.ico)
//   trayTemplate.png, @2x            16/32 px macOS menu-bar template (black on transparent)
//   tray.png, tray@2x.png            16/32 px coloured Windows tray icon
import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "resources");

// ---- PNG encoding -------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** rgba: Uint8Array of width*height*4, straight alpha. */
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- shapes (unit square, y down) -------------------------------------------------------

function roundRect(x, y, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const qx = Math.abs(x - cx) - ((x1 - x0) / 2 - r);
  const qy = Math.abs(y - cy) - ((y1 - y0) / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r <= 0;
}

function triangle(x, y, [ax, ay], [bx, by], [cx, cy]) {
  const s = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
  const d1 = s(x, y, ax, ay, bx, by);
  const d2 = s(x, y, bx, by, cx, cy);
  const d3 = s(x, y, cx, cy, ax, ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/** A speech bubble: rounded body + tail. `grow` dilates it (used to cut a gap). */
function bubble(x, y, b, grow = 0) {
  return (
    roundRect(x, y, b.x0 - grow, b.y0 - grow, b.x1 + grow, b.y1 + grow, b.r + grow) ||
    triangle(x, y, ...b.tail.map(([tx, ty]) => [tx, ty])) ||
    (grow > 0 && triangle(x, y, ...b.tailGrow))
  );
}

/** Bookmark ribbon with a V notch at the bottom. */
function ribbon(x, y, rb) {
  if (x < rb.x0 || x > rb.x1 || y < rb.y0 || y > rb.y1) return false;
  const mid = (rb.x0 + rb.x1) / 2;
  const notchTop = rb.y1 - rb.notch;
  if (y < notchTop) return true;
  // Inside the notch triangle → empty.
  return Math.abs(x - mid) / ((rb.x1 - rb.x0) / 2) > (rb.y1 - y) / rb.notch;
}

function makeBubbles(scale, offset) {
  const t = (v) => offset + v * scale;
  const back = {
    x0: t(0.36), y0: t(0.2), x1: t(0.86), y1: t(0.56), r: 0.09 * scale,
    tail: [[t(0.66), t(0.54)], [t(0.8), t(0.54)], [t(0.82), t(0.68)]],
  };
  back.tailGrow = back.tail;
  const front = {
    x0: t(0.14), y0: t(0.38), x1: t(0.64), y1: t(0.76), r: 0.09 * scale,
    tail: [[t(0.2), t(0.74)], [t(0.36), t(0.74)], [t(0.16), t(0.9)]],
  };
  front.tailGrow = [[t(0.17), t(0.72)], [t(0.41), t(0.72)], [t(0.12), t(0.96)]];
  const mark = { x0: t(0.43), x1: t(0.55), y0: t(0.38), y1: t(0.62), notch: 0.06 * scale };
  return { back, front, mark };
}

// ---- renderers ------------------------------------------------------------------------------

function render(size, shade, samples) {
  const out = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const c = shade((px + (sx + 0.5) / samples) / size, (py + (sy + 0.5) / samples) / size);
          if (!c) continue;
          const ca = c[3] / 255;
          r += c[0] * ca; g += c[1] * ca; b += c[2] * ca; a += ca;
        }
      }
      const i = (py * size + px) * 4;
      const n = samples * samples;
      if (a > 0) {
        out[i] = Math.round(r / a);
        out[i + 1] = Math.round(g / a);
        out[i + 2] = Math.round(b / a);
      }
      out[i + 3] = Math.round((a / n) * 255);
    }
  }
  return out;
}

const mix = (c0, c1, t) => c0.map((v, i) => Math.round(v + (c1[i] - v) * t));
const INDIGO = [79, 70, 229, 255];
const TEAL = [13, 148, 136, 255];
const WHITE = [255, 255, 255, 255];
const BACK_BUBBLE = [204, 251, 241, 255];
const AMBER = [245, 158, 11, 255];

/** Coloured mark. `inset` leaves the macOS icon-grid margin around the rounded square. */
function colourShade(inset) {
  const { back, front, mark } = makeBubbles(1 - inset * 2, inset);
  const radius = 0.225 * (1 - inset * 2);
  return (x, y) => {
    if (!roundRect(x, y, inset, inset, 1 - inset, 1 - inset, radius)) return null;
    if (ribbon(x, y, mark)) return AMBER;
    if (bubble(x, y, front)) return WHITE;
    if (bubble(x, y, back) && !bubble(x, y, front, 0.035 * (1 - inset * 2))) return BACK_BUBBLE;
    return mix(INDIGO, TEAL, (x + y) / 2);
  };
}

/** Template: black shapes on transparent; gaps and the ribbon are cut out. */
function templateShade() {
  const { back, front, mark } = makeBubbles(1.08, -0.04);
  const BLACK = [0, 0, 0, 255];
  return (x, y) => {
    if (bubble(x, y, front)) return ribbon(x, y, mark) ? null : BLACK;
    if (bubble(x, y, back) && !bubble(x, y, front, 0.07)) return BLACK;
    return null;
  };
}

mkdirSync(outDir, { recursive: true });
const write = (name, size, shade, samples) => {
  writeFileSync(join(outDir, name), encodePng(size, size, render(size, shade, samples)));
  console.log(`wrote resources/${name} (${size}×${size})`);
};

write("icon.png", 1024, colourShade(100 / 1024), 4);
write("trayTemplate.png", 16, templateShade(), 16);
write("trayTemplate@2x.png", 32, templateShade(), 16);
write("tray.png", 16, colourShade(0), 16);
write("tray@2x.png", 32, colourShade(0), 16);
