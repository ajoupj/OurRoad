import type { TransitJourney, TransitJourneyLeg, TransitJourneyRequest } from '@modu/contracts';
import { shortestIndexedPath } from '@modu/nav-core';
import { distanceM, type Point } from '../map/geo.ts';
import { subwayLines } from './subway-network.ts';

const MAX_STATION_DISTANCE_M = 1_200;
const WALK_METERS_PER_SECOND = 1.1;
const TRANSFER_SECONDS = 300;

type Station = Point & { line: string; name: string };
type Edge = { to: number; seconds: number; transfer: boolean };

const stations: Station[] = [];
const outgoing: Edge[][] = [];
const connect = (a: number, b: number, seconds: number, transfer: boolean) => {
  outgoing[a]!.push({ to: b, seconds, transfer });
  outgoing[b]!.push({ to: a, seconds, transfer });
};

for (const [line, stops] of Object.entries(subwayLines)) {
  const first = stations.length;
  for (const [name, lat, lng] of stops) {
    stations.push({ line, name, lat, lng });
    outgoing.push([]);
  }
  stops.forEach((stop, index) => {
    const seconds = stop[3];
    if (seconds !== null) connect(first + index, first + index + 1, seconds, false);
  });
}

const transfers = [
  ['수원역', '1호선', '수인분당선'],
  ['청량리역', '1호선', '수인분당선'],
  ['정자역', '수인분당선', '신분당선'],
  ['미금역', '수인분당선', '신분당선'],
] as const;

for (const [name, lineA, lineB] of transfers) {
  const a = stations.findIndex((station) => station.name === name && station.line === lineA);
  const b = stations.findIndex((station) => station.name === name && station.line === lineB);
  if (a >= 0 && b >= 0) connect(a, b, TRANSFER_SECONDS, true);
}

function nearbyStations(point: Point) {
  return stations.flatMap((station, node) => {
    const distance = distanceM(point, station);
    if (distance > MAX_STATION_DISTANCE_M) return [];
    return [{ node, walk: Math.round(distance / WALK_METERS_PER_SECOND) }];
  });
}

const minutes = (seconds: number) => Math.ceil(seconds / 60);

type TimedLeg = Omit<TransitJourneyLeg, 'duration_min'> & { seconds: number };

function walk(from: string | null, to: string | null, seconds: number): TimedLeg {
  return { mode: 'WALKING', label: null, from, to, seconds };
}

export function estimateOfflineSubway({
  origin,
  destination,
}: TransitJourneyRequest): TransitJourney | null {
  if (distanceM(origin, destination) < 100) return null;
  const departures = nearbyStations(origin);
  const arrivals = nearbyStations(destination);
  let best: TransitJourney | null = null;
  let bestSeconds = Infinity;

  for (const start of departures) {
    for (const end of arrivals) {
      const path = shortestIndexedPath(stations.length, start.node, end.node, (node, visit) => {
        outgoing[node]!.forEach(({ to, seconds }, index) => visit(to, seconds, index));
      });
      if (!path) continue;

      const legs: TimedLeg[] = [];
      if (start.walk > 0) legs.push(walk(null, stations[start.node]!.name, start.walk));
      let transferCount = 0;
      for (const step of path) {
        const edge = outgoing[step.node]![step.edge]!;
        const from = stations[step.node]!;
        const to = stations[edge.to]!;
        const last = legs.at(-1);
        if (edge.transfer) {
          transferCount += 1;
          legs.push(walk(from.name, to.name, edge.seconds));
        } else if (last?.mode === 'SUBWAY' && last.label === from.line) {
          last.to = to.name;
          last.seconds += edge.seconds;
        } else {
          legs.push({
            mode: 'SUBWAY',
            label: from.line,
            from: from.name,
            to: to.name,
            seconds: edge.seconds,
          });
        }
      }
      if (!legs.some((leg) => leg.mode === 'SUBWAY')) continue;
      if (end.walk > 0) legs.push(walk(stations[end.node]!.name, null, end.walk));
      const time = legs.reduce((sum, leg) => sum + leg.seconds, 0);
      if (time >= bestSeconds) continue;
      const walking = legs.reduce(
        (sum, leg) => sum + (leg.mode === 'WALKING' ? leg.seconds : 0),
        0,
      );
      bestSeconds = time;
      best = {
        id: `offline-subway-${start.node}-${end.node}`,
        mode: 'SUBWAY',
        total_min: minutes(time),
        walking_min: minutes(walking),
        transfers: transferCount,
        legs: legs.map(({ seconds, ...leg }) => ({ ...leg, duration_min: minutes(seconds) })),
      };
    }
  }

  return best;
}
