import native from '../../../modules/ourroad-vision/index.ts';
import { parseNativeBusPhotoResult, parseNativeVisionCheckResult } from './native-results.ts';

export function nativeVisionAvailable(): boolean {
  try {
    return native?.isAvailable() === true;
  } catch {
    return false;
  }
}

export function nativeBusTextRecognitionAvailable(): boolean {
  try {
    return (
      native?.isBusTextRecognitionAvailable?.() === true &&
      typeof native.recognizeBusTextInPhoto === 'function'
    );
  } catch {
    return false;
  }
}

async function prepared() {
  if (!native || !nativeVisionAvailable()) throw new Error('Native vision unavailable');
  await native.prepare();
  return native;
}

export async function recognizeBusPhoto(uri: string) {
  const module = await prepared();
  return parseNativeBusPhotoResult(await module.recognizeBusPhoto(uri));
}

export async function recognizeBusTextInPhoto(uri: string): Promise<string> {
  if (!native?.recognizeBusTextInPhoto) throw new Error('Native bus text recognition unavailable');
  return native.recognizeBusTextInPhoto(uri);
}

export async function runNativeVisionCheck(uri: string) {
  const module = await prepared();
  return parseNativeVisionCheckResult(await module.classifyLandcoverPhoto(uri));
}

export async function releaseNativeVision(): Promise<void> {
  if (native) await native.release();
}
