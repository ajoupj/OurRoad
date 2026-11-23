import type { DeviceAiHint } from '@modu/contracts';
import { useSyncExternalStore } from 'react';

export interface ReportLocation {
  lat: number;
  lng: number;
  accuracy_m: number;
  source: 'GNSS' | 'MAP_PICK';
  name?: string;
}

export interface ReportDraft {
  clientReportId: string;
  photoUri: string | null;
  shotAt: string | null;
  location: ReportLocation | null;
  note: string;
  sending: boolean;
  aiHint: DeviceAiHint | null;
  aiHintAttach: boolean;
}

export function uuidV4(rand: () => number = Math.random): string {
  const h = [...Array(32)].map(() => Math.floor(rand() * 16));
  h[12] = 4;
  h[16] = (h[16]! & 0x3) | 0x8;
  const s = h.map((n) => n.toString(16)).join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

const fresh = (): ReportDraft => ({
  clientReportId: uuidV4(),
  photoUri: null,
  shotAt: null,
  location: null,
  note: '',
  sending: false,
  aiHint: null,
  aiHintAttach: false,
});

let state: ReportDraft = fresh();
const listeners = new Set<() => void>();
const set = (next: ReportDraft) => {
  state = next;
  for (const l of listeners) l();
};

export const reportDraft = {
  getState: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  reset() {
    set(fresh());
  },
  update(patch: Partial<ReportDraft>) {
    set({ ...state, ...patch });
  },
};

export const useReportDraft = () =>
  useSyncExternalStore(reportDraft.subscribe, reportDraft.getState, reportDraft.getState);
