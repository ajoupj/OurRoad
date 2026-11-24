import { expect, it } from 'vitest';
import { walkLeg } from '../src/features/bus/scene.ts';

const origin = { lat: 37.27, lng: 127.01 };
const stop = { lat: 37.28, lng: 127.02 };

it('leaves the walking path unavailable when only the endpoints are known', () => {
  expect(walkLeg(null, origin, stop)).toEqual({ path: null, dashed: [] });
});

it('keeps walking network geometry and the unverified overlay when supplied', () => {
  const middle = { lat: 37.275, lng: 127.015 };
  const geometry = {
    coordinates: [
      [origin.lng, origin.lat],
      [middle.lng, middle.lat],
      [stop.lng, stop.lat],
    ],
  };
  const unverified = { geometry: { coordinates: geometry.coordinates.slice(1) } };

  expect(walkLeg({ geometry, unverified_spans: [unverified] }, origin, stop)).toEqual({
    path: [origin, middle, stop],
    dashed: [[middle, stop]],
  });
});
