import TextRecognition, { TextRecognitionScript } from '@react-native-ml-kit/text-recognition';
import type { ComponentType } from 'react';
import { busNumbersIn } from './bus-number.ts';
import type { BusPhotoReader, BusReaderHostProps } from './bus-photo-reader.tsx';

const textReader: BusPhotoReader = {
  detectsBusRegion: false,
  async read(uri) {
    const { text } = await TextRecognition.recognize(uri, TextRecognitionScript.KOREAN);
    return busNumbersIn(text);
  },
};

export function getBusPhotoReader(): BusPhotoReader {
  return textReader;
}

export const BusReaderHost: ComponentType<BusReaderHostProps> | null = null;
