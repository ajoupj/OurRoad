import { requireNativeView } from 'expo';
import type { ComponentType } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import native from '../../../modules/ourroad-vision/index.ts';

interface LiveBusCameraProps extends ViewProps {
  active: boolean;
  onCameraReady: () => void;
  onCameraError: (event: NativeSyntheticEvent<{ code: string }>) => void;
  onBusResult: (event: NativeSyntheticEvent<{ json: string }>) => void;
}

let liveCameraView: ComponentType<LiveBusCameraProps> | null = null;

export function getLiveBusCameraView(): ComponentType<LiveBusCameraProps> | null {
  try {
    if (!native?.isLiveBusCameraAvailable?.()) return null;
    liveCameraView ??= requireNativeView<LiveBusCameraProps>(
      'OurRoadVision',
      'OurRoadBusCameraView',
    );
    return liveCameraView;
  } catch {
    return null;
  }
}
