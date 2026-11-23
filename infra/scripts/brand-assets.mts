import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type SharpFn from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = ROOT;
const require = createRequire(join(ROOT, 'packages/ai/package.json'));
const sharp = require('sharp') as typeof SharpFn;

const MARK = 40;
const LO = 10;
const EDGE = 3;

type Rgba = { data: Buffer; width: number; height: number };

async function load(p: string) {
  const { data, info } = await sharp(p).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function modeColor(rgb: Buffer): [number, number, number] {
  const n = new Map<number, number>();
  for (let i = 0; i < rgb.length; i += 3) {
    const k = ((rgb[i]! >> 1) << 14) | ((rgb[i + 1]! >> 1) << 7) | (rgb[i + 2]! >> 1);
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  let best = 0;
  let key = 0;
  for (const [k, c] of n) if (c > best) [best, key] = [c, k];
  return [((key >> 14) & 127) * 2 + 1, ((key >> 7) & 127) * 2 + 1, (key & 127) * 2 + 1];
}

function keyOut(
  src: { data: Buffer; width: number; height: number },
  region: [number, number, number, number] = [0, 0, 1, 1],
): Rgba & { bg: [number, number, number] } {
  const { data, width, height } = src;
  const bg = modeColor(data);
  const n = width * height;
  const [rx0, ry0, rx1, ry1] = [
    region[0] * width,
    region[1] * height,
    region[2] * width,
    region[3] * height,
  ];
  const dist = new Float32Array(n);
  const mark = new Uint8Array(n);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (x < rx0 || x >= rx1 || y < ry0 || y >= ry1) continue;
      const i = k * 3;
      const p = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (Math.max(...p) - Math.min(...p) < 25 && Math.min(...p) > 200) continue;
      dist[k] = Math.hypot(p[0]! - bg[0], p[1]! - bg[1], p[2]! - bg[2]);
      if (dist[k]! > MARK) mark[k] = 1;
    }
  const core = new Uint8Array(n);
  for (let y = EDGE; y < height - EDGE; y++)
    for (let x = EDGE; x < width - EDGE; x++) {
      if (!mark[y * width + x]) continue;
      let all = true;
      for (let dy = -EDGE; dy <= EDGE && all; dy++)
        for (let dx = -EDGE; dx <= EDGE; dx++)
          if (!mark[(y + dy) * width + x + dx]) {
            all = false;
            break;
          }
      if (all) core[y * width + x] = 1;
    }
  const out = Buffer.alloc(n * 4);
  const R = EDGE * 2 + 1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      const o = k * 4;
      if (core[k]) {
        out[o] = data[k * 3]!;
        out[o + 1] = data[k * 3 + 1]!;
        out[o + 2] = data[k * 3 + 2]!;
        out[o + 3] = 255;
        continue;
      }
      if (dist[k]! <= LO) continue;
      let best = Infinity;
      let from = -1;
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const q = yy * width + xx;
          if (!core[q]) continue;
          const d = dx * dx + dy * dy;
          if (d < best) [best, from] = [d, q];
        }
      if (from < 0) continue;
      const f = [data[from * 3]!, data[from * 3 + 1]!, data[from * 3 + 2]!];
      let num = 0;
      let den = 0;
      for (let c = 0; c < 3; c++) {
        num += (data[k * 3 + c]! - bg[c]!) * (f[c]! - bg[c]!);
        den += (f[c]! - bg[c]!) ** 2;
      }
      const a = den > 0 ? Math.min(1, Math.max(0, num / den)) : 0;
      if (a === 0) continue;
      out[o] = f[0]!;
      out[o + 1] = f[1]!;
      out[o + 2] = f[2]!;
      out[o + 3] = Math.round(a * 255);
    }
  return { data: out, width, height, bg };
}

function bbox(img: Rgba): [number, number, number, number] {
  let [x0, y0, x1, y1] = [img.width, img.height, -1, -1];
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if (img.data[(y * img.width + x) * 4 + 3]! > 128) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  return [x0, y0, x1, y1];
}

async function trimmed(img: Rgba, pad: number) {
  const [x0, y0, x1, y1] = bbox(img);
  const left = Math.max(0, x0 - pad);
  const top = Math.max(0, y0 - pad);
  const w = Math.min(img.width, x1 + pad + 1) - left;
  const h = Math.min(img.height, y1 + pad + 1) - top;
  const buf = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } })
    .extract({ left, top, width: w, height: h })
    .png()
    .toBuffer();
  return { buf, width: w, height: h };
}

const hex = (c: [number, number, number]) =>
  `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();

async function onSquare(
  mark: { buf: Buffer; width: number; height: number },
  size: number,
  fit: number,
  bg: string | null,
  dy = 0,
) {
  const w = Math.round(size * fit);
  const h = Math.round((w * mark.height) / mark.width);
  const m = await sharp(mark.buf).resize(w, h, { kernel: 'lanczos3' }).png().toBuffer();
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: bg ?? { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      {
        input: m,
        left: Math.round((size - w) / 2),
        top: Math.round((size - h) / 2 + dy * size),
      },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function opaque(png: Buffer | Promise<Buffer>) {
  return sharp(await png)
    .flatten({ background: BG })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function write(rel: string, buf: Buffer | Promise<Buffer>) {
  const p = join(OUT, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, await buf);
  const meta = await sharp(p).metadata();
  console.log(`${rel} ${meta.width}x${meta.height}`);
}

const iconSrc = await load(join(ROOT, 'design/brand/source/app-icon.png'));
const mark0 = keyOut(iconSrc, [0.03, 0.12, 0.97, 0.92]);
const mark = await trimmed(mark0, 4);
const BG = hex(mark0.bg);
console.log('배경', BG, '표지', mark.width, 'x', mark.height);

const logoSrc = await load(join(ROOT, 'design/brand/source/logo-horizontal.png'));
const logo = await trimmed(keyOut(logoSrc), 8);

await write(
  'design/brand/mark.png',
  sharp(mark.buf).resize(1024, null, { kernel: 'lanczos3' }).png().toBuffer(),
);
await write(
  'design/brand/logo-horizontal.png',
  sharp(logo.buf).resize(1600, null, { kernel: 'lanczos3' }).png().toBuffer(),
);

await write('apps/mobile/assets/images/icon.png', opaque(onSquare(mark, 1024, 0.8, BG, 0.02)));
await write(
  'apps/mobile/assets/images/android-icon-foreground.png',
  onSquare(mark, 1024, 0.54, null, 0.01),
);
await write(
  'apps/mobile/assets/images/android-icon-background.png',
  sharp({ create: { width: 512, height: 512, channels: 4, background: BG } })
    .png()
    .toBuffer(),
);
const fg = await onSquare(mark, 1024, 0.54, null, 0.01);
await write(
  'apps/mobile/assets/images/android-icon-monochrome.png',
  sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#FFFFFF' } })
    .joinChannel(await sharp(fg).extractChannel(3).toBuffer())
    .png()
    .toBuffer(),
);
await write(
  'apps/mobile/assets/images/splash-icon.png',
  sharp(mark.buf).resize(600, null, { kernel: 'lanczos3' }).png().toBuffer(),
);
await write(
  'apps/mobile/assets/images/brand-mark.png',
  sharp(mark.buf).resize(192, null).png().toBuffer(),
);
await write(
  'apps/mobile/assets/images/brand-mark-hero.png',
  sharp(mark.buf)
    .resize(640, null, { kernel: 'lanczos3' })
    .png({ palette: true, quality: 95, effort: 10, compressionLevel: 9 })
    .toBuffer(),
);
const GLOW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000">
  <defs>
    <radialGradient id="b" cx="0.88" cy="0.08" r="0.62">
      <stop offset="0" stop-color="#12B5FF" stop-opacity="0.30"/>
      <stop offset="0.55" stop-color="#12B5FF" stop-opacity="0.10"/>
      <stop offset="1" stop-color="#12B5FF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="g" cx="0.08" cy="0.96" r="0.6">
      <stop offset="0" stop-color="#63E27F" stop-opacity="0.28"/>
      <stop offset="0.55" stop-color="#63E27F" stop-opacity="0.09"/>
      <stop offset="1" stop-color="#63E27F" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1000" height="1000" fill="url(#b)"/>
  <rect width="1000" height="1000" fill="url(#g)"/>
</svg>`;
await write(
  'apps/mobile/assets/images/hero-glow.png',
  sharp(Buffer.from(GLOW_SVG)).png({ compressionLevel: 9 }).toBuffer(),
);
await write('apps/mobile/assets/images/favicon.png', onSquare(mark, 256, 0.96, null));
await write('apps/mobile/public/apple-touch-icon.png', opaque(onSquare(mark, 180, 0.8, BG, 0.02)));

await write('apps/dashboard/src/app/icon.png', onSquare(mark, 256, 0.96, null));
await write('apps/dashboard/src/app/apple-icon.png', opaque(onSquare(mark, 180, 0.8, BG, 0.02)));
await write('apps/dashboard/src/components/brand-tile.png', onSquare(mark, 96, 0.8, BG, 0.02));
