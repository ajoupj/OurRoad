import { describe, expect, it } from 'vitest';
import { busWatchTimeout, initialBusWatch, stepBusWatch } from '../src/bus-watch.ts';

describe('bus arrival polling failure', () => {
  it('alerts when the first request fails and resumes after three successful polls', () => {
    const failure = busWatchTimeout(initialBusWatch(), 1_000, 15);

    expect(failure.next.state).toBe('STALE');
    expect(failure.events).toEqual([{ type: 'EVT-BUS-STALE' }]);

    let watch = failure.next;
    for (const at of [16_000, 31_000]) {
      const update = stepBusWatch(watch, { at, status: 'OK', first: null });
      expect(update.next.state).toBe('STALE');
      expect(update.events).toEqual([]);
      watch = update.next;
    }
    const recovery = stepBusWatch(watch, { at: 46_000, status: 'OK', first: null });
    expect(recovery.next.state).toBe('WAITING');
    expect(recovery.events).toEqual([{ type: 'EVT-BUS-RECOVERED' }]);
  });

  it('keeps the existing timeout grace period after a successful request', () => {
    const { next } = stepBusWatch(initialBusWatch(), { at: 1_000, status: 'OK', first: null });

    expect(busWatchTimeout(next, 31_000, 15)).toEqual({ next, events: [] });
    const timeout = busWatchTimeout(next, 31_001, 15);
    expect(timeout.next.state).toBe('STALE');
    expect(timeout.events).toEqual([{ type: 'EVT-BUS-STALE' }]);
  });
});
