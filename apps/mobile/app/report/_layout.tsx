import { Stack } from 'expo-router';
import { usesDirectNativeApi } from '../../src/api/runtime.ts';
import { VisionHost } from '../../src/features/vision/VisionHost.tsx';

export default function ReportLayout() {
  return (
    <>
      <Stack screenOptions={{ headerShown: false }} />
      {usesDirectNativeApi ? null : <VisionHost />}
    </>
  );
}
