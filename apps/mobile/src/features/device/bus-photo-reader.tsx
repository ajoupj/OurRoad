import type { ComponentType } from 'react';
import { busRoutes } from '../vision/native-results.ts';
import {
  nativeBusTextRecognitionAvailable,
  nativeVisionAvailable,
  recognizeBusPhoto,
  recognizeBusTextInPhoto,
  releaseNativeVision,
} from '../vision/native.ts';
import { busNumbersIn } from './bus-number.ts';

export interface BusPhotoReader {
  read(photoUri: string): Promise<string[]>;
  dispose?(): void;
}

export interface BusReaderHostProps {
  onReader(reader: BusPhotoReader): void;
}

const nativeBusPhotoReader: BusPhotoReader = {
  async read(uri) {
    return busRoutes(await recognizeBusPhoto(uri));
  },
  dispose() {
    void releaseNativeVision().catch(() => undefined);
  },
};

const busTextReader: BusPhotoReader = {
  async read(uri) {
    return busNumbersIn(await recognizeBusTextInPhoto(uri));
  },
};

export function getBusPhotoReader(): BusPhotoReader | null {
  if (nativeVisionAvailable()) return nativeBusPhotoReader;
  if (nativeBusTextRecognitionAvailable()) return busTextReader;
  return null;
}

export const BusReaderHost: ComponentType<BusReaderHostProps> | null = null;
