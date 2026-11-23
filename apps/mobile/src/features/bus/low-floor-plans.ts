import type { TransitPlan, TransitPlansResponse } from '@modu/contracts';
import { useEffect, useMemo, useState } from 'react';
import { fetchStationArrivals } from './api.ts';
import { lowFloorEta } from './arrival-estimate.ts';

export const LOW_FLOOR_PLAN_POLL_MS = 30_000;
export const LOW_FLOOR_ARRIVAL_MAX_AGE_MS = 45_000;

type Confirmation = { plan: TransitPlan; expiresAt: number };
type Check = { response: TransitPlansResponse };
type Snapshot = { check: Check; plans: Confirmation[]; checking: boolean };

export async function confirmedLowFloorPlans(
  response: TransitPlansResponse,
  signal: AbortSignal,
  load = fetchStationArrivals,
  now = Date.now,
): Promise<Confirmation[]> {
  if (response.source_mode !== 'live') return [];
  const direct = response.plans.filter(
    (plan) =>
      !plan.transfer && !plan.access_status && !plan.egress_status && plan.board_station.seq <= 500,
  );
  const byStation = new Map<
    string,
    Promise<Awaited<ReturnType<typeof fetchStationArrivals>> | null>
  >();

  const checks = await Promise.all(
    direct.map(async (plan) => {
      const board = plan.board_station;
      let pending = byStation.get(board.station_id);
      if (!pending) {
        pending = load(board.station_id, signal).catch(() => null);
        byStation.set(board.station_id, pending);
      }
      const arrivals = await pending;
      if (arrivals?.status !== 'live' || arrivals.station_id !== board.station_id) return null;
      const fetchedAt = Date.parse(arrivals.fetched_at);
      const age = now() - fetchedAt;
      if (!Number.isFinite(age) || age < -15_000 || age >= LOW_FLOOR_ARRIVAL_MAX_AGE_MS)
        return null;
      const walking = plan.access_walk?.duration_s ?? 0;
      const eligible = arrivals.items.some((arrival) => {
        if (arrival.route_id !== plan.route_id || arrival.stop_sequence !== board.seq) return false;
        const eta = lowFloorEta(arrival);
        return eta !== null && eta - Math.max(0, age / 1000) >= walking;
      });
      return eligible ? { plan, expiresAt: fetchedAt + LOW_FLOOR_ARRIVAL_MAX_AGE_MS } : null;
    }),
  );
  return signal.aborted ? [] : checks.filter((confirmation) => confirmation !== null);
}

export function useLowFloorPlanConfirmation(response: TransitPlansResponse | null) {
  // Each period with the filter enabled gets its own check, even for a cached response.
  const check = useMemo(() => (response ? { response } : null), [response]);
  const [snapshot, setSnapshot] = useState<Snapshot>();

  useEffect(() => {
    if (!check || check.response.plans.length === 0) return;
    const request = new AbortController();
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let plans: Confirmation[] = [];
    let checking = true;

    const publish = () => {
      const now = Date.now();
      clearTimeout(expiryTimer);
      plans = plans.filter(({ expiresAt }) => expiresAt > now);
      setSnapshot({ check, plans, checking });
      if (plans.length) {
        const nextExpiry = Math.min(...plans.map(({ expiresAt }) => expiresAt));
        expiryTimer = setTimeout(publish, nextExpiry - now);
      }
    };
    const refresh = async () => {
      const result = await confirmedLowFloorPlans(check.response, request.signal);
      if (request.signal.aborted) return;
      plans = result;
      checking = false;
      publish();
      pollTimer = setTimeout(() => {
        checking = true;
        publish();
        void refresh();
      }, LOW_FLOOR_PLAN_POLL_MS);
    };
    void refresh();
    return () => {
      request.abort();
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
    };
  }, [check]);

  return snapshot?.check === check ? snapshot : undefined;
}
