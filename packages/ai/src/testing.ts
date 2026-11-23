import sharp from 'sharp';
import type { DetectionBox, PrivacyDetector } from './privacy/detect.ts';

const near = (v: number, t: number) => Math.abs(v - t) <= 24;

export const syntheticMarkerDetector: PrivacyDetector = {
  name: 'synthetic-marker(test-only)',
  async detect(jpeg) {
    const { data, info } = await sharp(jpeg)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const boxes: DetectionBox[] = [];
    for (const [kind, rgb] of [
      ['FACE', [255, 0, 255]],
      ['PLATE', [0, 255, 255]],
    ] as const) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          const i = (y * info.width + x) * info.channels;
          if (near(data[i]!, rgb[0]) && near(data[i + 1]!, rgb[1]) && near(data[i + 2]!, rgb[2])) {
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
          }
        }
      }
      if (maxX >= 0)
        boxes.push({ kind, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, score: 0.9 });
    }
    return boxes;
  },
};

export async function syntheticPhoto(opts: {
  width?: number;
  height?: number;
  face?: { x: number; y: number; w: number; h: number };
  plate?: { x: number; y: number; w: number; h: number };
  gps?: boolean;
  format?: 'jpeg' | 'png' | 'heif';
  orientation?: number;
}): Promise<Buffer> {
  const width = opts.width ?? 1280;
  const height = opts.height ?? 960;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = (x >> 2) % 2 === 0 ? 40 : 210;
      raw.set([v, v, v], (y * width + x) * 3);
    }
  const rect = (
    r: { x: number; y: number; w: number; h: number },
    rgb: [number, number, number],
  ) => {
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++)
        if ((x + y) % 7 !== 0) raw.set(rgb, (y * width + x) * 3);
  };
  if (opts.face) rect(opts.face, [255, 0, 255]);
  if (opts.plate) rect(opts.plate, [0, 255, 255]);
  let img = sharp(raw, { raw: { width, height, channels: 3 } });
  if (opts.gps || opts.orientation) {
    img = img.withMetadata({
      ...(opts.orientation ? { orientation: opts.orientation } : {}),
      ...(opts.gps
        ? {
            exif: {
              IFD0: { Make: 'SyntheticCam', Model: 'Test', Software: 'modu-test' },
              IFD3: {
                GPSLatitudeRef: 'N',
                GPSLatitude: '37/1 15/1 4896/100',
                GPSLongitudeRef: 'E',
                GPSLongitude: '127/1 1/1 4296/100',
              },
            },
          }
        : {}),
    });
  }
  if (opts.format === 'png') return img.png().toBuffer();
  if (opts.format === 'heif') return img.heif({ compression: 'av1', quality: 70 }).toBuffer();
  return img.jpeg({ quality: 92 }).toBuffer();
}

export const readImageMeta = (buf: Buffer) => sharp(buf).metadata();

export async function regionStdDev(
  buf: Buffer,
  r: { left: number; top: number; width: number; height: number },
): Promise<number> {
  const part = await sharp(buf).extract(r).greyscale().png().toBuffer();
  const s = await sharp(part).stats();
  return s.channels[0]!.stdev;
}
