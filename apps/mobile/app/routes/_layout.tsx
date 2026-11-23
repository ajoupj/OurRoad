import { useReduceMotion } from '@modu/ui/native';
import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function RoutesLayout() {
  const reduceMotion = useReduceMotion();
  return (
    <Stack screenOptions={{ headerShown: false, ...(reduceMotion ? { animation: 'none' } : null) }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="segment/[edgeGroupId]" options={{ presentation: 'modal' }} />
      <Stack.Screen name="facility/[facilityId]" options={{ presentation: 'modal' }} />
      <Stack.Screen name="companion" options={{ presentation: 'modal' }} />
    </Stack>
  );
}
