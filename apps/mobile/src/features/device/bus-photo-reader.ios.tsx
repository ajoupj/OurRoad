import { BUS_ROLES, readBusRouteNumber, type BusReadParams } from '@modu/vision-engine';
import TextRecognition, { TextRecognitionScript } from '@react-native-ml-kit/text-recognition';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { RoleVisionHost } from '../vision/RoleVisionHost.tsx';
import { busNumbersIn } from './bus-number.ts';
import type { BusPhotoReader, BusReaderHostProps } from './bus-photo-reader.tsx';

const BUS_AI_ROLES = [BUS_ROLES.region, BUS_ROLES.text] as const;
const BUS_AI_EDGE = 1280;

async function photoToBase64(uri: string): Promise<string> {
  const out = await manipulateAsync(uri, [{ resize: { width: BUS_AI_EDGE } }], {
    compress: 0.7,
    format: SaveFormat.JPEG,
    base64: true,
  });
  if (!out.base64) throw new Error('no base64');
  return out.base64;
}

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

export function BusReaderHost({ onReader }: BusReaderHostProps) {
  return (
    <RoleVisionHost
      roles={BUS_AI_ROLES}
      onSession={(session, params) => {
        if (!session) {
          onReader(textReader);
          return;
        }
        onReader({
          detectsBusRegion: true,
          async read(uri) {
            const result = await readBusRouteNumber(session, await photoToBase64(uri), {
              region: params[BUS_ROLES.region] as BusReadParams | undefined,
              text: params[BUS_ROLES.text] as BusReadParams | undefined,
            });
            return result.route ? [result.route] : [];
          },
        });
      }}
    />
  );
}
