import type { LatLng } from '@modu/ui/map';
import { useSyncExternalStore } from 'react';
import { createExternalStore } from '../search/stores.ts';

type SearchedPlace = LatLng & { name: string; revision: number };
type TransitViewport = {
  center?: LatLng & { name?: string };
  stationId?: string;
};
type Viewports = { place?: SearchedPlace; transit: TransitViewport };

const STORAGE_KEY = 'modu.map-viewport.v1';
const emptyViewports: Viewports = { transit: {} };

function validPoint(point: LatLng | undefined): boolean {
  return (
    typeof point?.lat === 'number' &&
    typeof point.lng === 'number' &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180
  );
}

function restored(): Viewports {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
    if (raw) {
      const { place, transit } = JSON.parse(raw) as Viewports;
      return {
        place:
          validPoint(place) &&
          typeof place?.name === 'string' &&
          Number.isSafeInteger(place.revision)
            ? place
            : undefined,
        transit: validPoint(transit?.center) ? transit : {},
      };
    }
  } catch {
    // The app retains the viewport in memory when session storage is unavailable.
  }
  return emptyViewports;
}

const viewports = createExternalStore(restored());
let revision = viewports.get().place?.revision ?? 0;
const getPlace = () => viewports.get().place;
const getTransit = () => viewports.get().transit;

function save(next: Viewports) {
  viewports.set(next);
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Switching tabs still works through the in-memory store.
  }
}

export function selectMapPlace({ name, lat, lng }: LatLng & { name: string }): void {
  const place = { name, lat, lng, revision: ++revision };
  save({ place, transit: { center: place } });
}

export function clearMapPlace(expected: SearchedPlace | undefined): void {
  const current = viewports.get();
  if (expected && current.place === expected) save({ ...current, place: undefined });
}

export function setTransitViewport(
  update: TransitViewport | ((old: TransitViewport) => TransitViewport),
) {
  const current = viewports.get();
  const transit = typeof update === 'function' ? update(current.transit) : update;
  if (transit !== current.transit) save({ ...current, transit });
}

export function clearTransitViewport(expected: TransitViewport): TransitViewport | undefined {
  const current = viewports.get();
  if (current.transit !== expected) return undefined;
  if (!expected.center && !expected.stationId) return expected;
  const transit: TransitViewport = {};
  save({ ...current, transit });
  return transit;
}

export const useSelectedMapPlace = () =>
  useSyncExternalStore(viewports.subscribe, getPlace, getPlace);

export const useTransitViewport = () =>
  useSyncExternalStore(viewports.subscribe, getTransit, getTransit);
