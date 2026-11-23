import { PlaceCategory, PLACE_LIMIT_MAX, type Place } from '@modu/contracts';
import places from '../../../assets/offline/suwon-places.json';

type Coordinates = Pick<Place, 'lat' | 'lng'>;
type StoredPlace = (typeof places.places)[number];

const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');
const radians = Math.PI / 180;

function distance(a: Coordinates, b: Coordinates): number {
  const h =
    Math.sin(((b.lat - a.lat) * radians) / 2) ** 2 +
    Math.cos(a.lat * radians) *
      Math.cos(b.lat * radians) *
      Math.sin(((b.lng - a.lng) * radians) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function localPlace(item: StoredPlace, distanceM: number | null): Place {
  return {
    place_id: item.id,
    name: item.name,
    address: item.address ?? '',
    lat: item.lat,
    lng: item.lng,
    category: PlaceCategory.parse(item.category),
    in_service_area: true,
    distance_m: distanceM === null ? null : Math.round(distanceM),
  };
}

export function searchOfflinePlaces(query: string, near?: Coordinates): Place[] {
  const normalized = key(query);
  if (!normalized) return [];

  return places.places
    .flatMap((item) => {
      const names = [item.name, ...(item.aliases ?? [])].map(key);
      const address = key(item.address ?? '');
      const exact = names.includes(normalized);
      const begins = names.some((name) => name.startsWith(normalized));
      if (
        !begins &&
        !names.some((name) => name.includes(normalized)) &&
        !address.includes(normalized)
      ) {
        return [];
      }
      return [
        { item, rank: exact ? 0 : begins ? 1 : 2, metres: near ? distance(near, item) : null },
      ];
    })
    .sort((a, b) => a.rank - b.rank || (a.metres ?? 0) - (b.metres ?? 0))
    .slice(0, PLACE_LIMIT_MAX)
    .map(({ item, metres }) => localPlace(item, metres));
}

export function nearbyOfflinePlace(point: Coordinates): Place | null {
  let best: StoredPlace | undefined;
  let metres = 60;
  for (const item of places.places) {
    const current = distance(point, item);
    if (current < metres) {
      best = item;
      metres = current;
    }
  }
  return best ? localPlace(best, metres) : null;
}
