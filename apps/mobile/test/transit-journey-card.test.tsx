import type { TransitJourney } from '@modu/contracts';
import { fireEvent, render } from '@testing-library/react-native';
import { TransitJourneyCard } from '../src/features/bus/TransitJourneyCard.tsx';

jest.mock('../src/ui/Icon.tsx', () => ({ Icon: () => null }));

const journey: TransitJourney = {
  id: 'mixed',
  mode: 'BUS_AND_SUBWAY',
  total_min: 33,
  walking_min: 11,
  transfers: 1,
  legs: [
    { mode: 'WALKING', from: null, to: null, label: null, duration_min: 3 },
    { mode: 'BUS', from: '시청 정류장', to: '수원역', label: '11번', duration_min: 10 },
    { mode: 'WALKING', from: null, to: null, label: null, duration_min: 2 },
    { mode: 'SUBWAY', from: '수원역', to: '망포역', label: '수인분당선', duration_min: 12 },
    { mode: 'WALKING', from: null, to: null, label: null, duration_min: 6 },
  ],
};

test('shows the routes, endpoint stops and final walking time before expansion', async () => {
  const result = await render(
    <TransitJourneyCard journey={journey} originName="집" destinationName="도서관" />,
  );

  expect(result.getByText('11번 → 수인분당선')).toBeTruthy();
  expect(result.getByText('시청 정류장 승차 · 망포역 하차')).toBeTruthy();
  expect(result.getByText('목적지까지 도보 약 6분')).toBeTruthy();
  expect(result.queryByTestId('transit-journey-mixed-details')).toBeNull();

  await fireEvent.press(result.getByTestId('transit-journey-mixed'));

  expect(result.getByText('집 → 시청 정류장')).toBeTruthy();
  expect(result.getByText('시청 정류장 승차')).toBeTruthy();
  expect(result.getByText('수원역 하차')).toBeTruthy();
  expect(result.getByText('수원역에서 갈아타기')).toBeTruthy();
  expect(result.getByText('수원역 승차')).toBeTruthy();
  expect(result.getByText('망포역 하차')).toBeTruthy();
  expect(result.getByText('망포역 → 도서관')).toBeTruthy();
  expect(result.getByText('3분')).toBeTruthy();
  expect(result.getByText('2분')).toBeTruthy();
  expect(result.getByText('6분')).toBeTruthy();
});

test('shows unknown stops when they are missing and omits an unreported final walk', async () => {
  const result = await render(
    <TransitJourneyCard
      journey={{
        ...journey,
        id: 'unknown',
        mode: 'SUBWAY',
        legs: [{ mode: 'SUBWAY', from: null, to: null, label: '수인분당선', duration_min: 12 }],
      }}
    />,
  );

  expect(result.queryByTestId('transit-journey-unknown-final-walk')).toBeNull();
  await fireEvent.press(result.getByTestId('transit-journey-unknown'));
  expect(result.getByText('타는 곳 정보 없음')).toBeTruthy();
  expect(result.getByText('내리는 곳 정보 없음')).toBeTruthy();
});
