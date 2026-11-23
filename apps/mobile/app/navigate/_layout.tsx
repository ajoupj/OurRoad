import { useReduceMotion } from '@modu/ui/native';
import { Stack } from 'expo-router';

export default function NavigateLayout() {
  const reduceMotion = useReduceMotion();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        gestureEnabled: false,
        ...(reduceMotion ? { animation: 'none' } : null),
      }}
    />
  );
}
