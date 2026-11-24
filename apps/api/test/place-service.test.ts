import type { Pool } from '@modu/db';
import { describe, expect, it, vi } from 'vitest';
import type { PlaceProvider } from '../src/places/provider.ts';
import { createPlaceService, gridKey } from '../src/places/service.ts';

const origin = { lat: 37.26, lng: 127 };
const nearby = { lat: 37.261, lng: 127 };
const query = { q: '수원역', limit: 1 };

function fixture() {
  let now = 0;
  const search = vi.fn<PlaceProvider['search']>(async () => [
    { ...origin, id: 'fixture', name: '수원역', address: 'fixture', category: 'TRANSIT' },
  ]);
  const provider: PlaceProvider = {
    name: 'mock',
    search,
    reverse: async () => ({ label: 'fixture', address: 'fixture' }),
  };
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('st_pointonsurface')) return { rows: [origin] };
      if (sql.includes('st_dwithin')) return { rows: [{ i: 1, inside: true }] };
      throw new Error('Unexpected fixture query');
    },
  } as unknown as Pool;
  const service = createPlaceService({ provider, pool, cacheTtlMs: 60, now: () => now });
  return { service, search, setTime: (time: number) => (now = time) };
}

describe('place search cache distance', () => {
  it('updates the distance for the current location inside the same cache cell', async () => {
    const { service, search } = fixture();
    expect(gridKey(origin)).toBe(gridKey(nearby));

    const first = await service.search({ ...query, near: origin });
    const moved = await service.search({ ...query, near: nearby });
    const returned = await service.search({ ...query, near: origin });

    expect(first.cached).toBe(false);
    expect(first.items[0]?.distance_m).toBe(0);
    expect(moved.cached).toBe(true);
    expect(moved.items[0]?.distance_m).toBe(111);
    expect(returned.cached).toBe(true);
    expect(returned.items).toEqual(first.items);
    expect(search).toHaveBeenCalledOnce();
  });

  it('keeps distance null without a reference and refreshes the provider after expiry', async () => {
    const { service, search, setTime } = fixture();
    const first = await service.search(query);
    setTime(59);
    const cached = await service.search(query);
    setTime(60);
    const renewed = await service.search(query);

    expect(first.cached).toBe(false);
    expect(cached.cached).toBe(true);
    expect(renewed.cached).toBe(false);
    expect([first, cached, renewed].map((result) => result.items[0]?.distance_m)).toEqual([
      null,
      null,
      null,
    ]);
    expect(search).toHaveBeenCalledTimes(2);
  });
});
