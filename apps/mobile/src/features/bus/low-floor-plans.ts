import type { ConstraintKey, TransitPlan, TransitPlansResponse } from '@modu/contracts';
import { useEffect, useMemo, useState } from 'react';
import { fetchStationArrivals } from './api.ts';
import { lowFloorEta } from './arrival-estimate.ts';

export const LOW_FLOOR_PLAN_POLL_MS = 30_000;
export const LOW_FLOOR_ARRIVAL_MAX_AGE_MS = 45_000;

type Confirmation = { plan: TransitPlan; expiresAt: number };
type Check = {
  response: TransitPlansResponse;
  constraints: readonly ConstraintKey[];
  scope: string;
};
type Snapshot = { check: Check; plans: Confirmation[]; checking: boolean };

export function meetsLowFloorPlanConstraints(
  plan: TransitPlan,
  constraints: readonly ConstraintKey[],
): boolean {
  if (plan.transfer || plan.access_status || plan.egress_status || plan.board_station.seq > 500)
    return false;
  return [plan.access_walk, plan.egress_walk].every(
    (walk) =>
      walk === null ||
      (walk.status !== 'CONDITIONS_NOT_MET' &&
        (constraints.length === 0 ||
          (walk.status === 'CONDITIONS_MET' &&
            constraints.every((constraint) =>
              walk.constraint_checks.some(
                (check) => check.constraint === constraint && check.result === 'CONFIRMED_OK',
              ),
            )))),
  );
}

export async function confirmedLowFloorPlans(
  response: TransitPlansResponse,
  signal: AbortSignal,
  load = fetchStationArrivals,
  now = Date.now,
  constraints: readonly ConstraintKey[] = [],
): Promise<Confirmation[]> {
  if (response.source_mode !== 'live') return [];
  const direct = response.plans.filter((plan) => meetsLowFloorPlanConstraints(plan, constraints));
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
      const checkedAt = now();
      const age = checkedAt - fetchedAt;
      if (!Number.isFinite(age) || age < -15_000 || age >= LOW_FLOOR_ARRIVAL_MAX_AGE_MS)
        return null;
      const observedAt = Math.min(fetchedAt, checkedAt);
      const walking = plan.access_walk?.duration_s ?? 0;
      let latestDeparture = 0;
      for (const arrival of arrivals.items) {
        if (arrival.route_id !== plan.route_id || arrival.stop_sequence !== board.seq) continue;
        const eta = lowFloorEta(arrival);
        if (eta !== null)
          latestDeparture = Math.max(latestDeparture, observedAt + (eta - walking) * 1000);
      }
      const expiresAt = Math.min(latestDeparture, observedAt + LOW_FLOOR_ARRIVAL_MAX_AGE_MS);
      return expiresAt > checkedAt ? { plan, expiresAt } : null;
    }),
  );
  return signal.aborted ? [] : checks.filter((confirmation) => confirmation !== null);
}

export function useLowFloorPlanConfirmation(
  response: TransitPlansResponse | null,
  constraints: readonly ConstraintKey[],
  scope: string,
) {
  // Revalidate cached plans each time the route or filter changes.
  const check = useMemo(
    () => (response ? { response, constraints, scope } : null),
    [constraints, response, scope],
  );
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
      const result = await confirmedLowFloorPlans(
        check.response,
        request.signal,
        fetchStationArrivals,
        Date.now,
        check.constraints,
      );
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
