import { WalkRoute, type TransitPlan } from '@modu/contracts';
import { buildManeuvers, DEFAULT_NAV_POLICY } from '@modu/nav-core';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BusPlanCard } from '../src/features/bus/BusPlanCard.tsx';

jest.mock('../src/ui/Icon.tsx', () => ({ Icon: () => null }));

const board = { station_id: 'stop-1', seq: 1, name: '시청', lat: 35.18, lng: 128.1, distance_m: 0 };
const alight = {
  station_id: 'stop-2',
  seq: 5,
  name: '종합경기장',
  lat: 35.181,
  lng: 128.12,
  distance_m: 120,
};
const coordinates: [number, number][] = [
  [alight.lng, alight.lat],
  [128.122, 35.182],
];
const walk = WalkRoute.parse({
  route_id: `rt_${'0'.repeat(26)}`,
  rank: 1,
  status: 'NOT_EVALUATED',
  distance_m: 220,
  duration_s: 240,
  geometry: { type: 'LineString', coordinates },
  constraint_checks: [],
  unknown_segments: [],
  verified_ratio: 1,
  unverified_spans: [],
  condition_violations: [],
  connectors: [],
  report_flags: [],
  segment_attributes: [],
  rest_facilities: [],
  environment: null,
  maneuvers: buildManeuvers(
    [{ coords: coordinates, lengthM: 220, isCrossing: false, isElevator: false }],
    DEFAULT_NAV_POLICY.lead_distances.voice,
  ),
});
const plan: TransitPlan = {
  plan_id: 'trip-1',
  route_id: 'route-120',
  route_no: '120',
  direction_name: '혁신도시',
  board_station: board,
  alight_station: alight,
  stops_count: 4,
  est_ride_min: 8,
  access_walk: null,
  access_status: null,
  egress_walk: walk,
  egress_status: null,
  low_floor_hint: 'UNKNOWN',
  note_key: 'transit.estimate_only',
  transfer: null,
};

test('shows the bus, boarding and alighting stops, and the routed final walk on the result card', async () => {
  const onSelect = jest.fn();
  await render(<BusPlanCard plan={plan} lowFloorOnly={false} onSelect={onSelect} />);
  expect(screen.getByText('120번 버스 탑승')).toBeTruthy();
  expect(screen.getByText(/시청 승차.*혁신도시 방면/)).toBeTruthy();
  expect(screen.getByText('종합경기장 하차')).toBeTruthy();
  expect(screen.getByText('목적지까지 도보 약 4분')).toBeTruthy();
  expect(screen.queryByTestId('bus-plan-step-walk-first')).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', { name: /120번.*종합경기장 하차.*도보 약 4분/ }),
  );
  expect(onSelect).toHaveBeenCalledWith(plan);
});

test('reads the final walk after the last bus, even if the walk is only estimated', async () => {
  const withTransfer: TransitPlan = {
    ...plan,
    egress_walk: null,
    transfer: {
      route_id: 'route-130',
      route_no: '130',
      direction_name: '진주역',
      walk: null,
      walk_m: 0,
      board_station: { ...alight, distance_m: 0 },
      alight_station: { ...alight, station_id: 'stop-3', name: '진주역', distance_m: 300 },
      stops_count: 3,
      est_ride_min: 6,
    },
  };
  await render(<BusPlanCard plan={withTransfer} lowFloorOnly={false} onSelect={jest.fn()} />);
  expect(
    screen.getByRole('button', {
      name: /종합경기장 하차.*같은 정류장에서 갈아타기.*130번.*진주역 하차.*도보 약 5분/,
    }),
  ).toBeTruthy();
  expect(screen.getByText('확인된 길 없음')).toBeTruthy();
});
