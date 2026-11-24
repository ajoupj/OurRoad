import type { ConstraintKey } from '@modu/contracts';
import { useSyncExternalStore } from 'react';
import { secureStore, STORAGE_KEYS, type KeyValueStore } from '../../platform/storage.ts';

export interface TripPoint {
  kind: 'current' | 'place';
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export interface TripState {
  origin: TripPoint | null;
  destination: TripPoint | null;
  companion: ConstraintKey[];
}

export function hasTripCoordinates(
  point: TripPoint | null | undefined,
): point is TripPoint & { lat: number; lng: number } {
  return point?.lat !== undefined && point.lng !== undefined;
}

export function createExternalStore<T>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next: T) {
      state = next;
      for (const l of listeners) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

const trip = createExternalStore<TripState>({ origin: null, destination: null, companion: [] });

export const tripStore = {
  getState: trip.get,
  subscribe: trip.subscribe,
  setField(
    field: 'origin' | 'destination',
    point: TripPoint | null,
    { skipIfUnchanged = false }: { skipIfUnchanged?: boolean } = {},
  ) {
    const current = trip.get();
    const previous = current[field];
    if (
      skipIfUnchanged &&
      (previous === point ||
        (previous &&
          point &&
          previous.kind === point.kind &&
          previous.name === point.name &&
          previous.address === point.address &&
          previous.lat === point.lat &&
          previous.lng === point.lng))
    )
      return;
    trip.set({
      ...current,
      [field]: point,
      ...(field === 'destination' ? { companion: [] } : {}),
    });
  },
  setCompanion(companion: ConstraintKey[]) {
    trip.set({ ...trip.get(), companion });
  },
  swap(before: TripState, start: TripPoint & { lat: number; lng: number }) {
    if (trip.get() !== before || !hasTripCoordinates(before.destination)) return false;
    trip.set({ ...before, origin: before.destination, destination: start });
    return true;
  },
  reset() {
    trip.set({ origin: null, destination: null, companion: [] });
  },
};

export const useTrip = () =>
  useSyncExternalStore(tripStore.subscribe, tripStore.getState, tripStore.getState);

export type FavoriteLabel = 'HOME' | 'WORK' | 'CUSTOM';

export interface Favorite {
  id: string;
  label: FavoriteLabel;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export const FAVORITE_CUSTOM_MAX = 20;

function isFavorite(v: unknown): v is Favorite {
  if (!v || typeof v !== 'object') return false;
  const f = v as Record<string, unknown>;
  return (
    typeof f.id === 'string' &&
    (f.label === 'HOME' || f.label === 'WORK' || f.label === 'CUSTOM') &&
    typeof f.name === 'string' &&
    typeof f.address === 'string' &&
    typeof f.lat === 'number' &&
    typeof f.lng === 'number'
  );
}

export function createFavoritesStore(kv: KeyValueStore = secureStore) {
  const s = createExternalStore<{ ready: boolean; items: Favorite[] }>({ ready: false, items: [] });

  async function persist(items: Favorite[]): Promise<void> {
    const before = new Set((s.get().items ?? []).map((f) => f.id));
    for (const f of items) await kv.set(`fav.${f.id}`, JSON.stringify(f));
    await kv.set(STORAGE_KEYS.favoritesIndex, JSON.stringify(items.map((f) => f.id)));
    for (const id of before) if (!items.some((f) => f.id === id)) await kv.remove(`fav.${id}`);
    s.set({ ready: true, items });
  }

  return {
    getState: s.get,
    subscribe: s.subscribe,
    async hydrate(): Promise<void> {
      let ids: unknown;
      try {
        ids = JSON.parse((await kv.get(STORAGE_KEYS.favoritesIndex)) ?? '[]');
      } catch {
        ids = [];
      }
      const items: Favorite[] = [];
      for (const id of Array.isArray(ids) ? ids : []) {
        if (typeof id !== 'string') continue;
        try {
          const f: unknown = JSON.parse((await kv.get(`fav.${id}`)) ?? 'null');
          if (isFavorite(f)) items.push(f);
        } catch {
          /* 무시 */
        }
      }
      s.set({ ready: true, items });
    },
    async add(input: Omit<Favorite, 'id'>): Promise<boolean> {
      const items = s
        .get()
        .items.filter((f) => input.label === 'CUSTOM' || f.label !== input.label);
      if (
        input.label === 'CUSTOM' &&
        items.filter((f) => f.label === 'CUSTOM').length >= FAVORITE_CUSTOM_MAX
      ) {
        return false;
      }
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      await persist([...items, { ...input, id }]);
      return true;
    },
    async remove(id: string): Promise<void> {
      await persist(s.get().items.filter((f) => f.id !== id));
    },
    async move(id: string, delta: -1 | 1): Promise<void> {
      const items = [...s.get().items];
      const i = items.findIndex((f) => f.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= items.length) return;
      [items[i], items[j]] = [items[j]!, items[i]!];
      await persist(items);
    },
  };
}

export type FavoritesStore = ReturnType<typeof createFavoritesStore>;

export const favoritesStore = createFavoritesStore();

export const useFavorites = () =>
  useSyncExternalStore(favoritesStore.subscribe, favoritesStore.getState, favoritesStore.getState);
