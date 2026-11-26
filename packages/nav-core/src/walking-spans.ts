import {
  ROUTE_CROSSING_SPAN_MAX,
  UNVERIFIED_SPAN_COORDS_MAX,
  type UnverifiedSpan,
} from '@modu/contracts';
import { dist, localFrame } from './geo.ts';

type Point = [lng: number, lat: number];
type SegmentGeometry = { coords: readonly Point[] };

export function collectWalkingSpans<T extends SegmentGeometry>(
  segments: readonly T[],
  cumulative: readonly number[],
  matches: (segment: T) => boolean,
  limit: number,
): UnverifiedSpan[] {
  const spans: UnverifiedSpan[] = [];
  let lastIndex = -2;
  segments.forEach((segment, index) => {
    const { coords } = segment;
    if (coords.length < 2 || !matches(segment)) return;
    const endM = Math.round(cumulative[index + 1]!);
    const previous = spans.at(-1);
    const lastPoint = previous?.geometry.coordinates.at(-1);
    const firstPoint = coords[0]!;
    if (
      previous &&
      lastIndex === index - 1 &&
      lastPoint?.[0] === firstPoint[0] &&
      lastPoint?.[1] === firstPoint[1] &&
      previous.geometry.coordinates.length + coords.length - 1 <= UNVERIFIED_SPAN_COORDS_MAX
    ) {
      previous.end_m = endM;
      previous.geometry.coordinates.push(...coords.slice(1));
    } else {
      const coordinates =
        coords.length <= UNVERIFIED_SPAN_COORDS_MAX
          ? [...coords]
          : Array.from(
              { length: UNVERIFIED_SPAN_COORDS_MAX },
              (_, i) =>
                coords[Math.round((i * (coords.length - 1)) / (UNVERIFIED_SPAN_COORDS_MAX - 1))]!,
            );
      spans.push({
        start_m: Math.round(cumulative[index]!),
        end_m: endM,
        geometry: { type: 'LineString', coordinates },
      });
    }
    lastIndex = index;
  });
  if (spans.length <= limit) return spans;
  return spans
    .sort((a, b) => b.end_m - b.start_m - (a.end_m - a.start_m))
    .slice(0, limit)
    .sort((a, b) => a.start_m - b.start_m);
}

/** Use the same projection as walking guidance to locate each segment along the route. */
export function walkingSegmentOffsets(segments: readonly SegmentGeometry[]): number[] {
  const origin = segments[0]?.coords[0];
  if (!origin) return [0];
  const frame = localFrame({ lng: origin[0], lat: origin[1] });
  const cumulative = [0];
  let previous = frame.toXY({ lng: origin[0], lat: origin[1] });
  let alongM = 0;
  for (const { coords } of segments) {
    for (const [lng, lat] of coords) {
      const point = frame.toXY({ lng, lat });
      alongM += dist(previous, point);
      previous = point;
    }
    cumulative.push(alongM);
  }
  return cumulative;
}

export function routeCrossingSpans(
  segments: readonly (SegmentGeometry & { isCrossing: boolean })[],
  cumulative?: readonly number[],
): UnverifiedSpan[] {
  if (!segments.some((segment) => segment.isCrossing)) return [];
  return collectWalkingSpans(
    segments,
    cumulative ?? walkingSegmentOffsets(segments),
    (segment) => segment.isCrossing,
    ROUTE_CROSSING_SPAN_MAX,
  );
}
