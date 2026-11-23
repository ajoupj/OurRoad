import * as Location from 'expo-location';

export type WatchOptions = Pick<
  Location.LocationOptions,
  'accuracy' | 'distanceInterval' | 'timeInterval' | 'mayShowUserSettingsDialog'
>;

export function watchPosition(
  options: WatchOptions,
  callback: (loc: Location.LocationObject) => void,
): Promise<Location.LocationSubscription> {
  return Location.watchPositionAsync(options, callback);
}
