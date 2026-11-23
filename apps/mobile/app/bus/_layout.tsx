import { useReduceMotion } from '@modu/ui/native';
import { Stack } from 'expo-router';

export default function BusLayout() {
  const reduceMotion = useReduceMotion();
  return (
    <Stack
      screenOptions={{ headerShown: false, ...(reduceMotion ? { animation: 'none' } : null) }}
    />
  );
}
