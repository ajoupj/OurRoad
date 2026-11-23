import sharp from 'sharp';
import type { DetectionBox } from './detect.ts';
import { SANITIZE } from './exif-strip.ts';

export const BLUR_MARGIN = 0.2;

export interface Region {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function expandBox(b: DetectionBox, size: { width: number; height: number }): Region | null {
  const mx = b.w * BLUR_MARGIN;
  const my = b.h * BLUR_MARGIN;
  const left = Math.max(0, Math.floor(b.x - mx));
  const top = Math.max(0, Math.floor(b.y - my));
  const right = Math.min(size.width, Math.ceil(b.x + b.w + mx));
  const bottom = Math.min(size.height, Math.ceil(b.y + b.h + my));
  if (right - left < 1 || bottom - top < 1) return null;
  return { left, top, width: right - left, height: bottom - top };
}

export async function blurRegions(
  jpeg: Buffer,
  size: { width: number; height: number },
  boxes: DetectionBox[],
): Promise<Buffer> {
  const regions = boxes.map((b) => expandBox(b, size)).filter((r): r is Region => r !== null);
  if (regions.length === 0) return jpeg;
  const patches = await Promise.all(
    regions.map(async (r) => ({
      input: await sharp(jpeg)
        .extract(r)
        .blur(Math.max(8, Math.min(r.width, r.height) / 3))
        .toBuffer(),
      left: r.left,
      top: r.top,
    })),
  );
  return sharp(jpeg).composite(patches).jpeg({ quality: SANITIZE.quality }).toBuffer();
}
