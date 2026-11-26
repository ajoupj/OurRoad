import { PreferenceKey, WalkRouteRequest } from '@modu/contracts';
import {
  addToday,
  defaultSettings,
  easyRouteOptions,
  routeProfileOf,
  setTired,
} from '../src/features/settings/schema.ts';

const day = '2026-11-25';
const defaults = defaultSettings(false, `${day}T09:00:00+09:00`);

test('uses custom routing for legacy personal conditions and keeps explicit types', () => {
  const temporary = addToday(defaults, day);
  expect(routeProfileOf(temporary)).toBe('DEFAULT');
  expect(routeProfileOf({ ...temporary, preferences: ['PREFER_SHADE'] })).toBe('CUSTOM');
  expect(routeProfileOf({ ...defaults, constraints: ['AVOID_NARROW'] })).toBe('CUSTOM');
  expect(
    routeProfileOf({ ...temporary, preferences: ['PREFER_SHADE'], route_profile: 'COMFORT' }),
  ).toBe('COMFORT');
});

test('tired preferences fit the request limit without removing explicit selections', () => {
  const preferences = PreferenceKey.options.filter(
    (p) => p !== 'PREFER_REST_SPACING' && p !== 'PREFER_GENTLE',
  );
  const settings = setTired({ ...defaults, preferences }, day, true);
  const options = easyRouteOptions(settings, day);
  const request = WalkRouteRequest.parse({
    origin: { lat: 37.26, lng: 127.03 },
    destination: { lat: 37.27, lng: 127.04 },
    constraints: [],
    ...options,
  });
  expect(request.pace).toBe('TIRED');
  expect(request.preferences).toHaveLength(8);
  expect(request.preferences).toEqual(expect.arrayContaining(preferences));
  expect(request.preferences).toContain('PREFER_REST_SPACING');
});
