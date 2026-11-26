import type { TransitPlan } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';

const SLOW_M_PER_MIN = 60;
const AT_STOP_M = 10;

export interface TransferPart {
  routeNo: string;
  fromStop: string;
  toStop: string;
  sameStop: boolean;
  walkMin: number;
  walkM: number;
  walkVerified: boolean;
  rideMin: number;
  stops: number;
  alightStop: string;
}

export interface Itinerary {
  walkToMin: number;
  walkToM: number;
  walkToVerified: boolean;
  walkToPartly: boolean;
  waitMin: number | null;
  rideMin: number;
  stops: number;
  walkFromMin: number;
  walkFromM: number;
  walkFromVerified: boolean;
  walkFromPartly: boolean;
  totalMin: number;
  transfer: TransferPart | null;
}

const minutes = (s: number) => Math.max(1, Math.round(s / 60));

function walkPart(
  walk: TransitPlan['access_walk'],
  status: TransitPlan['access_status'],
  straightM: number,
): { min: number; m: number; verified: boolean; partly: boolean } {
  if (walk)
    return {
      min: minutes(walk.duration_s),
      m: walk.distance_m,
      verified: true,
      partly: walk.status === 'PARTLY_UNVERIFIED',
    };
  if (status === null && straightM < AT_STOP_M)
    return { min: 0, m: straightM, verified: true, partly: false };
  return {
    min: Math.max(1, Math.ceil(straightM / SLOW_M_PER_MIN)),
    m: straightM,
    verified: false,
    partly: false,
  };
}

export function itinerary(p: TransitPlan, arrivalMin: number | null): Itinerary {
  const to = walkPart(p.access_walk, p.access_status, p.board_station.distance_m);
  const lastAlight = p.transfer?.alight_station ?? p.alight_station;
  const from = walkPart(p.egress_walk, p.egress_status, lastAlight.distance_m);
  const waitMin = arrivalMin === null ? null : Math.max(0, arrivalMin - to.min);
  const tr = p.transfer;
  const sameStop = tr?.board_station.station_id === p.alight_station.station_id && !tr.walk;
  const transfer: TransferPart | null = tr
    ? {
        routeNo: tr.route_no,
        fromStop: p.alight_station.name,
        toStop: tr.board_station.name,
        sameStop,
        walkMin: tr.walk
          ? minutes(tr.walk.duration_s)
          : sameStop
            ? 0
            : Math.max(1, Math.ceil(tr.walk_m / SLOW_M_PER_MIN)),
        walkM: tr.walk?.distance_m ?? tr.walk_m,
        walkVerified: sameStop || tr.walk !== null,
        rideMin: tr.est_ride_min,
        stops: tr.stops_count,
        alightStop: tr.alight_station.name,
      }
    : null;
  return {
    walkToMin: to.min,
    walkToM: to.m,
    walkToVerified: to.verified,
    walkToPartly: to.partly,
    waitMin,
    rideMin: p.est_ride_min,
    stops: p.stops_count,
    walkFromMin: from.min,
    walkFromM: from.m,
    walkFromVerified: from.verified,
    walkFromPartly: from.partly,
    totalMin:
      to.min +
      (waitMin ?? 0) +
      p.est_ride_min +
      (transfer ? transfer.walkMin + transfer.rideMin : 0) +
      from.min,
    transfer,
  };
}

export function clock(d: Date): { screen: string; speech: string } {
  const h24 = d.getHours();
  const ap = t(h24 < 12 ? 'itin.ap.am' : 'itin.ap.pm');
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  const m = d.getMinutes();
  const params = { ap, h, m, mm: String(m).padStart(2, '0') };
  return { screen: t('itin.clock', params), speech: tSpeech('itin.clock', params) };
}

export function etaText(now: Date, it: Itinerary): { screen: string; speech: string } {
  const c = clock(new Date(now.getTime() + it.totalMin * 60_000));
  return {
    screen: t('itin.eta', { clock: c.screen }),
    speech: t('itin.eta', { clock: c.speech }),
  };
}
