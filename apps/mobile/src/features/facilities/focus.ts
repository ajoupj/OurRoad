import type { RouteFacilityItem } from '@modu/contracts';
import { useSyncExternalStore } from 'react';

export interface FacilityFocus {
  items: readonly RouteFacilityItem[];
  selectedId: string | null;
}

const EMPTY: FacilityFocus = { items: [], selectedId: null };
let state: FacilityFocus = EMPTY;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const facilityFocus = {
  get: (): FacilityFocus => state,
  setItems(items: readonly RouteFacilityItem[]) {
    const keep = state.selectedId !== null && items.some((i) => i.facility_id === state.selectedId);
    state = { items, selectedId: keep ? state.selectedId : null };
    emit();
  },
  select(id: string | null) {
    state = { ...state, selectedId: id };
    emit();
  },
  reset() {
    if (state === EMPTY) return;
    state = EMPTY;
    emit();
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  },
};

export const useFacilityFocus = (): FacilityFocus =>
  useSyncExternalStore(facilityFocus.subscribe, facilityFocus.get, facilityFocus.get);
