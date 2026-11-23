import { LightSensor } from 'expo-sensors';
import { Platform } from 'react-native';

export async function lightAvailable(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await LightSensor.isAvailableAsync();
  } catch {
    return false;
  }
}

export function watchLight(onLux: (lux: number, at: number) => void): () => void {
  LightSensor.setUpdateInterval(1000);
  const sub = LightSensor.addListener((m) =>
    onLux(m.illuminance, Number.isFinite(m.timestamp) ? m.timestamp * 1000 : Date.now()),
  );
  return () => sub.remove();
}
