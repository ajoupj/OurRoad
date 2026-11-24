import type {
  FacilitiesAlongRouteRequest,
  FacilityInterest,
  RouteFacilityItem,
  RouteLevel,
  WalkRoute,
} from '@modu/contracts';
import { FACILITY_ROUTE_MAX_COORDS } from '@modu/contracts';
import { isCopyKey, t, tSpeech, type CopyKey } from '@modu/copy';
import type { MapDot, MapScene } from '@modu/ui/map';

export const INTEREST_ORDER: FacilityInterest[] = [
  'DISABILITY_FACILITY',
  'TOILET',
  'COOLING_SHELTER',
  'BUS_STOP',
];

export function buildFacilitiesRequest(
  route: WalkRoute,
  interests: readonly FacilityInterest[],
  constraints: readonly FacilitiesAlongRouteRequest['constraints'][number][],
  level?: RouteLevel,
): FacilitiesAlongRouteRequest {
  return {
    route: { geometry: thin(route.geometry), route_id: route.route_id },
    interests: INTEREST_ORDER.filter((i) => interests.includes(i)),
    constraints: [...constraints],
    ...(level ? { level } : {}),
  };
}

export const isUnverified = (item: Pick<RouteFacilityItem, 'access_status'>) =>
  item.access_status === 'UNVERIFIED';

export const statusText = (item: Pick<RouteFacilityItem, 'access_status'>) =>
  isUnverified(item)
    ? { screen: t('fac.unverified'), speech: tSpeech('fac.unverified') }
    : { screen: t('fac.verified'), speech: t('fac.verified') };

export const summaryText = (items: readonly Pick<RouteFacilityItem, 'access_status'>[]) =>
  items.length === 0
    ? t('fac.none')
    : items.some(isUnverified)
      ? t('fac.summary_plain', { n: items.length })
      : t('fac.summary', { n: items.length });

function thin(g: WalkRoute['geometry']): FacilitiesAlongRouteRequest['route']['geometry'] {
  const c = g.coordinates as [number, number][];
  if (c.length <= FACILITY_ROUTE_MAX_COORDS) return { type: 'LineString', coordinates: c };
  const step = (c.length - 1) / (FACILITY_ROUTE_MAX_COORDS - 1);
  const out: [number, number][] = [];
  for (let i = 0; i < FACILITY_ROUTE_MAX_COORDS - 1; i += 1) out.push(c[Math.round(i * step)]!);
  out.push(c[c.length - 1]!);
  return { type: 'LineString', coordinates: out };
}

export const typeName = (item: Pick<RouteFacilityItem, 'type' | 'source_label_key'>) =>
  item.source_label_key === 'fac.source.jinju_bf'
    ? t('fac.type.bf_certified')
    : t(`fac.type.${item.type}` as CopyKey);

export const interestName = (i: FacilityInterest) => t(`fac.interest.${i}` as CopyKey);

export function positionText(item: RouteFacilityItem): { screen: string; speech: string } {
  if (item.side === 'ON_ROUTE') {
    const p = { d: item.distance_from_start_m };
    return { screen: t('fac.position_on', p), speech: tSpeech('fac.position_on', p) };
  }
  const p = {
    d: item.distance_from_start_m,
    side: t(`fac.side.${item.side}`),
    o: item.offset_m,
  };
  return { screen: t('fac.position', p), speech: tSpeech('fac.position', p) };
}

export function rowSpeech(item: RouteFacilityItem): string {
  const base = {
    d: item.distance_from_start_m,
    type: typeName(item),
    name: item.name,
    status: statusText(item).speech,
  };
  return item.side === 'ON_ROUTE'
    ? t('fac.row_on', base)
    : t('fac.row', { ...base, side: t(`fac.side.${item.side}`) });
}

export function accessBadges(item: RouteFacilityItem): string[] {
  const a = item.access_info;
  const out: string[] = [];
  if (a.ramp === 'PRESENT') out.push(t('fac.access.ramp'));
  if (a.elevator === 'PRESENT') out.push(t('fac.access.elevator'));
  if (a.accessible_toilet === 'PRESENT') out.push(t('fac.access.accessible_toilet'));
  return out;
}

export function accessLines(item: RouteFacilityItem): { screen: string; speech: string }[] {
  const a = item.access_info;
  const presence = (name: string, v: 'PRESENT' | 'ABSENT' | 'UNKNOWN') => {
    const text = t('fac.access.item', { name, value: t(`fac.presence.${v}`) });
    return { screen: text, speech: text };
  };
  const kerbName = t('fac.access.kerb');
  const kerb =
    a.entrance_kerb_cm === null
      ? presence(kerbName, 'UNKNOWN')
      : {
          screen: t('fac.access.item', {
            name: kerbName,
            value: t('fac.kerb_cm', { cm: a.entrance_kerb_cm }),
          }),
          speech: t('fac.access.item', {
            name: kerbName,
            value: tSpeech('fac.kerb_cm', { cm: a.entrance_kerb_cm }),
          }),
        };
  return [
    presence(t('fac.access.ramp'), a.ramp),
    presence(t('fac.access.elevator'), a.elevator),
    presence(t('fac.access.accessible_toilet'), a.accessible_toilet),
    kerb,
  ];
}

export function sourceLine(item: RouteFacilityItem): string | null {
  if (!isCopyKey(item.source_label_key)) return null;
  const source = t(item.source_label_key as CopyKey);
  return item.verified_at
    ? t('fac.detail.source_line', { source, date: item.verified_at })
    : source;
}

export interface Chip {
  key: FacilityInterest | 'ALL';
  label: string;
  speech: string;
  count: number;
}

export function chips(items: RouteFacilityItem[], interests: readonly FacilityInterest[]): Chip[] {
  const all: Chip = {
    key: 'ALL',
    label: t('fac.chip.all', { n: items.length }),
    speech: tSpeech('fac.chip.all', { n: items.length }),
    count: items.length,
  };
  return [
    all,
    ...INTEREST_ORDER.filter((i) => interests.includes(i)).map((i) => {
      const n = items.filter((x) => x.interest === i).length;
      const p = { name: interestName(i), n };
      return { key: i, label: t('fac.chip.one', p), speech: tSpeech('fac.chip.one', p), count: n };
    }),
  ];
}

export const SAME_STOP_ALONG_M = 150;
export function mergeStops(items: readonly RouteFacilityItem[]): RouteFacilityItem[] {
  const out: RouteFacilityItem[] = [];
  for (const i of items) {
    const twin =
      i.interest === 'BUS_STOP' &&
      out.some(
        (o) =>
          o.interest === 'BUS_STOP' &&
          o.name === i.name &&
          Math.abs(o.distance_from_start_m - i.distance_from_start_m) <= SAME_STOP_ALONG_M,
      );
    if (!twin) out.push(i);
  }
  return out;
}

export function facilityMapLayer(
  items: readonly RouteFacilityItem[],
  selectedId: string | null,
): { dots: MapDot[]; markers: MapScene['markers'] } {
  const dots: MapDot[] = [];
  const markers: MapScene['markers'] = [];
  for (const i of items) {
    const position = { lat: i.lat, lng: i.lng };
    if (i.facility_id === selectedId)
      markers.push({
        id: `fac-${i.facility_id}`,
        kind: 'POINT',
        position,
        label: `${typeName(i)} ${i.name}`,
      });
    else if (i.interest !== 'BUS_STOP')
      dots.push({
        id: `fac-${i.facility_id}`,
        kind: 'FACILITY',
        position,
      });
  }
  return { dots, markers };
}
