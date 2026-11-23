import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export interface OurRoadVisionModule {
  isAvailable(): boolean;
  isLiveBusCameraAvailable?: () => boolean;
  isBusTextRecognitionAvailable?: () => boolean;
  prepare(): Promise<string>;
  recognizeBusPhoto(uri: string): Promise<string>;
  recognizeBusTextInPhoto?: (uri: string) => Promise<string>;
  classifyLandcoverPhoto(uri: string): Promise<string>;
  runtimeInfo(): Promise<string>;
  release(): Promise<boolean>;
}

const OurRoadVision =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<OurRoadVisionModule>('OurRoadVision')
    : null;

export default OurRoadVision;
