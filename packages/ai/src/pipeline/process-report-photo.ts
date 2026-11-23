import { markBlurred, type BlurredJpeg } from '../classifier/port.ts';
import { blurRegions } from '../privacy/blur.ts';
import { DETECTION_MIN_SCORE, type PrivacyDetector } from '../privacy/detect.ts';
import { assertNoMetadata, sanitizeImage } from '../privacy/exif-strip.ts';

export interface ProcessedPhoto {
  jpeg: BlurredJpeg;
  width: number;
  height: number;
  faces: number;
  plates: number;
}

export async function processReportPhoto(
  input: Buffer,
  detector: PrivacyDetector,
): Promise<ProcessedPhoto> {
  const clean = await sanitizeImage(input);
  const size = { width: clean.width, height: clean.height };
  const boxes = (await detector.detect(clean.jpeg, size)).filter(
    (b) => b.score >= DETECTION_MIN_SCORE,
  );
  const jpeg = await blurRegions(clean.jpeg, size, boxes);
  await assertNoMetadata(jpeg);
  return {
    jpeg: markBlurred(jpeg),
    ...size,
    faces: boxes.filter((b) => b.kind === 'FACE').length,
    plates: boxes.filter((b) => b.kind === 'PLATE').length,
  };
}
