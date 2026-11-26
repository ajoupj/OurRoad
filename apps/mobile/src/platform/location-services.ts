import * as Location from 'expo-location';
import { Platform } from 'react-native';

export async function locationServicesEnabled(): Promise<boolean> {
  if (Platform.OS === 'android') {
    try {
      // The master switch can be on even when the GPS or network provider reports unavailable.
      return (await Location.getProviderStatusAsync()).locationServicesEnabled;
    } catch {
      // Older native modules can still answer the original provider check.
    }
  }
  return Location.hasServicesEnabledAsync();
}
