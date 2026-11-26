import type { TransitArrivalsResponse } from '@modu/contracts';
import { expect, it, vi } from 'vitest';
import { startBusWatch, type BusWatchDeps } from '../src/features/bus/watch.ts';

vi.mock('react-native', () => ({ AppState: {} }));
vi.mock('../src/features/bus/api.ts', () => ({ fetchArrivals: vi.fn() }));
vi.mock('../src/guidance-output/index.ts', () => ({ guidanceOutput: {} }));

const fresh: TransitArrivalsResponse = {
  status: 'OK',
  fetched_at: null,
  source_time: null,
  source_age_s: null,
  poll_after_s: 15,
  arrivals: [
    {
      order: 1,
      predict_min: 1,
      remaining_stops: 1,
      plate_no: 'fixture-bus',
      low_floor: null,
      stable: true,
    },
  ],
  source_mode: 'live',
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function watchFixture(fetch: NonNullable<BusWatchDeps['fetch']>) {
  const views: Array<string | null> = [];
  const events: string[] = [];
  let now = 1_000;
  let poll: (() => void) | undefined;
  let appStateChange: Parameters<NonNullable<BusWatchDeps['onAppState']>>[0] | undefined;
  const stop = startBusWatch(
    { stationId: 'fixture-stop', routeId: 'fixture-route', routeNo: 'fixture' },
    ({ watch }) => views.push(watch.state),
    {
      fetch,
      now: () => now,
      setTimer: (next) => {
        poll = next;
        return 1;
      },
      clearTimer: () => undefined,
      onAppState: (listener) => {
        appStateChange = listener;
        return () => {
          appStateChange = undefined;
        };
      },
      emit: (event) => events.push(event.type),
    },
  );
  return {
    views,
    events,
    stop,
    appState(state: Parameters<NonNullable<typeof appStateChange>>[0]) {
      if (!appStateChange) throw new Error('Expected an active AppState listener');
      appStateChange(state);
    },
    pollAt(at: number) {
      now = at;
      if (!poll) throw new Error('Expected a scheduled poll');
      poll();
    },
  };
}

it('suppresses a failed response that arrives after the watch is stopped', async () => {
  const deferred = Promise.withResolvers<TransitArrivalsResponse>();
  const fetch = vi.fn().mockResolvedValueOnce(fresh).mockReturnValueOnce(deferred.promise);
  const watch = watchFixture(fetch);
  await settle();
  watch.pollAt(32_000);
  watch.stop();

  deferred.reject(new Error('simulated network loss'));
  await settle();

  expect(watch.views).toEqual(['ARRIVING_NOW']);
  expect(watch.events).toEqual(['EVT-BUS-APPROACH']);
});

it('waits for a fresh poll before announcing when an in-flight response lands in background', async () => {
  const deferred = Promise.withResolvers<TransitArrivalsResponse>();
  const fetch = vi.fn().mockReturnValueOnce(deferred.promise).mockResolvedValue(fresh);
  const watch = watchFixture(fetch);
  try {
    watch.appState('background');
    deferred.resolve(fresh);
    await settle();
    expect(watch.views).toEqual([]);
    expect(watch.events).toEqual([]);

    watch.appState('active');
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(watch.views).toEqual(['ARRIVING_NOW']);
    expect(watch.events).toEqual(['EVT-BUS-APPROACH']);
  } finally {
    watch.stop();
  }
});

it('shows the next outage even when a repeated voice alert is suppressed', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('simulated network loss'));
  const watch = watchFixture(fetch);
  await settle();
  expect(watch.views).toEqual(['STALE']);

  for (const at of [16_000, 31_000, 46_000, 61_000]) {
    fetch.mockResolvedValueOnce(fresh);
    watch.pollAt(at);
    await settle();
  }
  expect(watch.views.at(-1)).toBe('ARRIVING_NOW');

  watch.pollAt(92_000);
  await settle();
  watch.stop();

  expect(watch.views.at(-1)).toBe('STALE');
  expect(watch.events).toEqual(['EVT-BUS-STALE', 'EVT-BUS-RECOVERED', 'EVT-BUS-APPROACH']);
});
