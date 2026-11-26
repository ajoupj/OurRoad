import { t } from '@modu/copy';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { announce } from '../../platform/a11y.ts';
import { resolveOrigin } from '../routes/request.ts';
import { hasTripCoordinates, tripStore, type TripPoint } from './stores.ts';

const RESULT_PATHS = {
  routes: '/routes',
  transit: '/bus/options',
  subway: '/bus/options?filter=subway',
} as const;
type TripMode = keyof typeof RESULT_PATHS;

export function tripResultPath(next: string | undefined) {
  return next === 'routes' || next === 'transit' || next === 'subway' ? RESULT_PATHS[next] : null;
}

export function openTripPlanner(mode: TripMode): void {
  if (hasTripCoordinates(tripStore.getState().destination)) router.navigate(RESULT_PATHS[mode]);
  else router.navigate({ pathname: '/search', params: { field: 'destination', next: mode } });
}

export function useTripSwap() {
  const request = useRef<AbortController | null>(null);
  const [swapping, setSwapping] = useState(false);

  useFocusEffect(
    useCallback(
      () => () => {
        if (request.current) {
          request.current.abort();
          request.current = null;
          setSwapping(false);
        }
      },
      [],
    ),
  );

  const swap = async () => {
    const before = tripStore.getState();
    if (request.current || !hasTripCoordinates(before.destination)) return;
    const { origin } = before;
    if (origin?.kind === 'place' && hasTripCoordinates(origin)) {
      if (tripStore.swap(before, origin)) announce(t('trip.swapped'));
      return;
    }

    const token = new AbortController();
    request.current = token;
    setSwapping(true);
    const resolved = await resolveOrigin(origin, { signal: token.signal });
    if (request.current !== token) return;
    request.current = null;
    setSwapping(false);
    if (tripStore.getState() !== before) return;
    if (resolved.status === 'unavailable') {
      announce(t('route.location_unavailable'));
      router.navigate('/search?field=origin');
      return;
    }

    const start: TripPoint & { lat: number; lng: number } = {
      kind: 'current',
      name: origin?.name ?? t('search.current_location'),
      lat: resolved.origin.lat,
      lng: resolved.origin.lng,
    };
    if (tripStore.swap(before, start)) announce(t('trip.swapped'));
  };

  return { swap, swapping };
}
