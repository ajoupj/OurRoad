import { expect, it } from 'vitest';
import { buildRide, rideFix, startRide } from '../src/alighting.ts';
import { localFrame } from '../src/geo.ts';

const frame = localFrame({ lat: 37.23, lng: 127.06 });

function stopsAt(points: readonly [x: number, y: number][]) {
  return points.map(([x, y], i) => ({
    ...frame.toLatLng({ x, y }),
    seq: i + 1,
    station_id: String(i + 1),
    name: 'Stop ' + (i + 1),
  }));
}

it.each([false, true])('waits until the final leg of a loop (shape supplied: %s)', (withShape) => {
  const stops = stopsAt([
    [0, 0],
    [300, 0],
    [300, 300],
    [10, 30],
  ]);
  const shape = withShape ? stops.map(({ lat, lng }) => [lng, lat] as const) : null;
  const g = buildRide({ stops, shape, board_seq: 1, alight_seq: 4 });
  let ride = startRide(g, 1_000);
  const fix = (x: number, y: number, at: number) => {
    const step = rideFix(g, ride, { ...frame.toLatLng({ x, y }), accuracy_m: 5, at });
    ride = step.ride;
    return step;
  };

  expect(fix(0, 0, 2_000)).toMatchObject({ ride: { state: 'BOARDED' }, events: [] });
  expect(fix(300, 0, 3_000)).toMatchObject({ ride: { state: 'BOARDED' }, events: [] });
  expect(fix(271, 273, 4_000)).toMatchObject({
    ride: { state: 'NEXT_IS_ALIGHT' },
    events: [{ type: 'EVT-ALIGHT-NEXT', stop: 'Stop 4' }],
  });
  expect(fix(39, 57, 5_000)).toMatchObject({
    ride: { state: 'ALIGHT_NOW' },
    events: [{ type: 'EVT-ALIGHT-NOW', stop: 'Stop 4' }],
  });
  expect(fix(10, 30, 6_000).events).toEqual([]);
});

it('keeps the bell at boarding for a short adjacent trip and then announces alighting', () => {
  const stops = stopsAt([
    [0, 0],
    [25, 0],
  ]);
  const g = buildRide({ stops, board_seq: 1, alight_seq: 2 });
  const ride = startRide(g, 1_000);
  const first = rideFix(g, ride, { ...stops[0]!, accuracy_m: 5, at: 2_000 });
  expect(first.events).toEqual([{ type: 'EVT-ALIGHT-NEXT', stop: 'Stop 2' }]);
  const second = rideFix(g, first.ride, { ...stops[1]!, accuracy_m: 5, at: 3_000 });
  expect(second.events).toEqual([{ type: 'EVT-ALIGHT-NOW', stop: 'Stop 2' }]);
});

it('holds an ambiguous first estimate that can still be at the boarding stop', () => {
  const stops = stopsAt([
    [0, 0],
    [300, 0],
    [300, 300],
    [10, 15],
  ]);
  const g = buildRide({ stops, board_seq: 1, alight_seq: 4 });
  const ride = startRide(g, 1_000);
  const ambiguous = rideFix(g, ride, { ...stops[3]!, accuracy_m: 25, at: 2_000 });

  expect(ambiguous).toMatchObject({ ride: { along: null, state: 'BOARDED' }, events: [] });
  expect(rideFix(g, ambiguous.ride, { ...stops[3]!, accuracy_m: 5, at: 3_000 }).events).toEqual([
    { type: 'EVT-ALIGHT-NOW', stop: 'Stop 4' },
  ]);
});

it('accepts a late first fix at a separate destination while retaining the existing progress window', () => {
  const stops = stopsAt([
    [0, 0],
    [1_100, 0],
    [2_200, 0],
    [3_300, 0],
    [4_400, 0],
  ]);
  const g = buildRide({ stops, board_seq: 1, alight_seq: 5 });
  const ride = startRide(g, 1_000);
  const boarded = rideFix(g, ride, { ...stops[0]!, accuracy_m: 5, at: 2_000 });
  const destination = { ...stops[4]!, accuracy_m: 5, at: 3_000 };

  expect(rideFix(g, boarded.ride, destination).events).toEqual([]);
  expect(rideFix(g, ride, destination).events).toEqual([
    { type: 'EVT-ALIGHT-NOW', stop: 'Stop 5' },
  ]);
});

it('continues to hold an overlapping estimate until the preceding stop has been reached', () => {
  const stops = stopsAt([
    [0, 0],
    [300, 0],
    [300, 300],
    [10, 15],
  ]);
  const g = buildRide({ stops, board_seq: 1, alight_seq: 4 });
  const boarded = rideFix(g, startRide(g, 1_000), { ...stops[0]!, accuracy_m: 5, at: 2_000 });
  const reportedAlight = { ...stops[3]!, accuracy_m: 25 };
  const ambiguous = rideFix(g, boarded.ride, { ...reportedAlight, at: 3_000 });
  const repeated = rideFix(g, ambiguous.ride, { ...reportedAlight, at: 4_000 });

  for (const step of [ambiguous, repeated]) {
    expect(step).toMatchObject({
      ride: { along: boarded.ride.along, state: 'BOARDED' },
      events: [],
    });
  }

  const approach = rideFix(g, repeated.ride, {
    ...frame.toLatLng({ x: 271, y: 272 }),
    accuracy_m: 5,
    at: 5_000,
  });
  expect(approach.events).toEqual([{ type: 'EVT-ALIGHT-NEXT', stop: 'Stop 4' }]);
  expect(rideFix(g, approach.ride, { ...reportedAlight, at: 6_000 }).events).toEqual([
    { type: 'EVT-ALIGHT-NOW', stop: 'Stop 4' },
  ]);
});
