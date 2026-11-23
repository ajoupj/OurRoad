import { Stack } from 'expo-router';
import { VisionHost } from '../../src/features/vision/VisionHost.tsx';

export default function ReportLayout() {
  return (
    <>
      <Stack screenOptions={{ headerShown: false }} />
      <VisionHost />
    </>
  );
}
