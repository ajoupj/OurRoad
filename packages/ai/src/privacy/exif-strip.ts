import sharp from 'sharp';

export const SANITIZE = { quality: 85, maxEdge: 2048, maxInputPixels: 50_000_000 } as const;

export class ImageDecodeError extends Error {
  constructor() {
    super('image decode failed');
    this.name = 'ImageDecodeError';
  }
}

export interface SanitizedImage {
  jpeg: Buffer;
  width: number;
  height: number;
}

export async function probeImage(buf: Buffer): Promise<{ width: number; height: number }> {
  try {
    const m = await sharp(buf, {
      failOn: 'error',
      limitInputPixels: SANITIZE.maxInputPixels,
    }).metadata();
    if (!m.width || !m.height) throw new ImageDecodeError();
    const swap = (m.orientation ?? 1) >= 5;
    return swap ? { width: m.height, height: m.width } : { width: m.width, height: m.height };
  } catch {
    throw new ImageDecodeError();
  }
}

export async function sanitizeImage(buf: Buffer): Promise<SanitizedImage> {
  try {
    const { data, info } = await sharp(buf, {
      failOn: 'error',
      limitInputPixels: SANITIZE.maxInputPixels,
    })
      .rotate()
      .resize({
        width: SANITIZE.maxEdge,
        height: SANITIZE.maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: SANITIZE.quality })
      .toBuffer({ resolveWithObject: true });
    await assertNoMetadata(data);
    return { jpeg: data, width: info.width, height: info.height };
  } catch (err) {
    if (err instanceof MetadataLeftError) throw err;
    throw new ImageDecodeError();
  }
}

export class MetadataLeftError extends Error {
  constructor() {
    super('metadata left after strip');
    this.name = 'MetadataLeftError';
  }
}

export async function assertNoMetadata(jpeg: Buffer): Promise<void> {
  const m = await sharp(jpeg).metadata();
  if (m.exif || m.xmp || m.iptc || m.icc) throw new MetadataLeftError();
}
