import type { TransitPlan, TransitPlansResponse } from '@modu/contracts';
import { fetchStationArrivals } from './api.ts';

export const LOW_FLOOR_PLAN_POLL_MS = 30_000;

export async function confirmedLowFloorPlans(
  response: TransitPlansResponse,
  signal: AbortSignal,
  load = fetchStationArrivals,
  now = Date.now,
): Promise<TransitPlan[]> {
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
      const age = (now() - Date.parse(arrivals.fetched_at)) / 1000;
      if (age < -15 || age > 45 || !Number.isFinite(age)) return null;
      const walking = plan.access_walk?.duration_s ?? 0;
      const eligible = arrivals.items.some((arrival) => {
        if (arrival.route_id !== plan.route_id || arrival.stop_sequence !== board.seq) return false;
        const eta =
          arrival.low_floor_eta_seconds ??
          (arrival.low_floor === true ? arrival.eta_seconds : null);
        return eta !== null && eta - Math.max(0, age) >= walking;
      });
      return eligible ? plan : null;
    }),
  );
  return signal.aborted ? [] : checks.filter((plan): plan is TransitPlan => plan !== null);
}
