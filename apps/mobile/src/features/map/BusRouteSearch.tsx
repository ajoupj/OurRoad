import {
  BusRoutesSearchResponse,
  type BusRouteHit,
  type RouteStopsResponse,
} from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { DEFAULT_MAP_CENTER, type LatLng } from '@modu/ui/map';
import { AppText, Button } from '@modu/ui/native';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, ApiError } from '../../api/client.ts';
import { Icon } from '../../ui/Icon.tsx';
import { fetchRouteStops } from '../bus/api.ts';
import { RouteVehicleMap } from '../bus/RouteVehicleMap.tsx';
import { isOffline } from '../offline/fallback.ts';
import { isJinjuTransitArea } from '../region/transit-area.ts';
import { SEARCH_DEBOUNCE_MS, searchPlaces } from '../search/places.ts';

export type { BusRouteHit } from '@modu/contracts';

const RADIUS_M = 600;
const STOPS_PAGE_SIZE = 12;

type SearchResult =
  | { kind: 'ready'; items: BusRouteHit[]; around?: string }
  | { kind: 'offline' }
  | { kind: 'error' }
  | { kind: 'unavailable' };

async function nearbyRoutes(query: string, center: LatLng, signal: AbortSignal) {
  return api.post(
    '/v1/transit/routes/search',
    { ...center, query, radius_m: RADIUS_M },
    BusRoutesSearchResponse,
    signal,
  );
}

async function lookup(query: string, center: LatLng, signal: AbortSignal): Promise<SearchResult> {
  if (await isOffline()) return { kind: 'offline' };
  try {
    const routeNo = query
      .replace(/^버스\s*/, '')
      .replace(/\s*번(?:\s*버스)?$/, '')
      .trim();
    if (!query || /^[A-Za-z]*\d[A-Za-z0-9-]*$/.test(routeNo)) {
      const { items } = await nearbyRoutes(routeNo, center, signal);
      return { kind: 'ready', items };
    }

    const matched = await searchPlaces(query, center, undefined, signal).catch(() => null);
    if (signal.aborted) return { kind: 'error' };
    const place = matched?.items[0];
    if (place) {
      const { items } = await nearbyRoutes('', { lat: place.lat, lng: place.lng }, signal);
      if (items.length > 0 || isJinjuTransitArea(place))
        return { kind: 'ready', items, around: place.name };
    }
    const { items } = await nearbyRoutes(query, center, signal);
    return { kind: 'ready', items };
  } catch (error) {
    return {
      kind: error instanceof ApiError && error.status === 404 ? 'unavailable' : 'error',
    };
  }
}

const headwayText = ([min, max]: [number, number]) =>
  min === max ? `${min}분` : `${min}~${max}분`;

function RouteStops({ route }: { route: BusRouteHit }) {
  const focused = useIsFocused();
  const { id: routeId, schedule } = route;
  const [data, setData] = useState<RouteStopsResponse | null | undefined>();
  const stops = data ? data.stops : data;
  const [visible, setVisible] = useState(STOPS_PAGE_SIZE);
  useEffect(() => {
    if (!focused || data !== undefined) return undefined;
    const request = new AbortController();
    void fetchRouteStops(routeId, undefined, request.signal).then(
      (response) => {
        if (!request.signal.aborted) setData(response);
      },
      () => {
        if (!request.signal.aborted) setData(null);
      },
    );
    return () => request.abort();
  }, [routeId, data, focused]);

  return (
    <View
      testID={`map-bus-stops-${routeId}`}
      style={{
        borderTopWidth: 1,
        borderTopColor: colorAt('line.divider'),
        padding: space['3'],
        gap: space['2'],
      }}
    >
      {schedule ? (
        <View style={{ gap: space['1'] }}>
          {schedule.outbound ? (
            <AppText variant="label">
              {`상행 첫차 ${schedule.outbound.first}, 막차 ${schedule.outbound.last}`}
            </AppText>
          ) : null}
          {schedule.return ? (
            <AppText variant="label">
              {`하행 첫차 ${schedule.return.first}, 막차 ${schedule.return.last}`}
            </AppText>
          ) : null}
          <AppText variant="label" tone="ink.600">
            {`운행 정보 기준일 ${new Intl.DateTimeFormat('ko-KR', {
              dateStyle: 'medium',
              timeZone: 'UTC',
            }).format(new Date(schedule.asOf))}`}
          </AppText>
        </View>
      ) : null}
      {routeId.startsWith('JJB') ? <RouteVehicleMap route={route} routeStops={data} /> : null}
      <AppText variant="label" weight={700} accessibilityRole="header">
        {t('bus.stops_title')}
      </AppText>
      {stops === undefined ? (
        <AppText accessibilityLiveRegion="polite">{t('map.list.loading')}</AppText>
      ) : null}
      {stops === null ? (
        <>
          <AppText accessibilityRole="alert">정류장 순서를 불러오지 못했어요.</AppText>
          <Button label={t('bus.retry')} variant="secondary" onPress={() => setData(undefined)} />
        </>
      ) : null}
      {stops?.length === 0 ? <AppText tone="ink.600">등록된 정류장이 없어요.</AppText> : null}
      {stops?.slice(0, visible).map((stop) => (
        <View
          key={stop.seq}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
        >
          <Icon name="circle-small" size={20} tone="brand.route" />
          <AppText style={{ flex: 1 }}>{stop.name}</AppText>
        </View>
      ))}
      {stops && stops.length > visible ? (
        <Button
          label="정류장 더 보기"
          variant="secondary"
          onPress={() => setVisible((current) => current + STOPS_PAGE_SIZE)}
        />
      ) : null}
    </View>
  );
}

export function BusRouteSearch({
  query,
  center = DEFAULT_MAP_CENTER,
  onRoutePress,
}: {
  query: string;
  center?: LatLng;
  onRoutePress?: (route: BusRouteHit) => void;
}) {
  const focused = useIsFocused();
  const q = query.trim().slice(0, 64);
  const lat = Math.round(center.lat * 10_000) / 10_000;
  const lng = Math.round(center.lng * 10_000) / 10_000;
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([q, lat, lng, attempt]);
  const [result, setResult] = useState<{ key: string; value: SearchResult } | null>(null);
  const [open, setOpen] = useState<{ key: string; id: string } | null>(null);

  useEffect(() => {
    if (!focused) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void lookup(q, { lat, lng }, controller.signal).then((value) => {
          if (!controller.signal.aborted) setResult({ key, value });
        });
      },
      q ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, lat, lng, key, focused]);

  const value = result?.key === key ? result.value : null;
  const title =
    value?.kind === 'ready' && value.around
      ? `${value.around} 주변 버스`
      : q
        ? '버스 노선 검색 결과'
        : '가까운 버스 노선';
  const message =
    value === null
      ? '버스 노선을 찾고 있어요.'
      : value.kind === 'offline' || value.kind === 'unavailable'
        ? '지금은 버스 노선 검색을 이용할 수 없어요.'
        : value.kind === 'error'
          ? '버스 노선을 불러오지 못했어요. 다시 시도해 주세요.'
          : value.items.length === 0
            ? '이 지역에서 찾은 버스 노선이 없어요.'
            : null;

  return (
    <View testID="map-bus-route-search" style={{ gap: space['3'] }}>
      <View style={{ gap: space['1'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="label" tone="ink.600">
          지도 주변에서 조회할 수 있는 버스 노선을 보여줘요.
        </AppText>
      </View>
      {message ? (
        <AppText testID="map-bus-route-status" accessibilityLiveRegion="polite" tone="ink.600">
          {message}
        </AppText>
      ) : null}
      {value?.kind === 'error' || value?.kind === 'offline' ? (
        <Button
          label={t('bus.retry')}
          variant="secondary"
          onPress={() => setAttempt((n) => n + 1)}
        />
      ) : null}
      {value?.kind === 'ready'
        ? value.items.map((route) => {
            const expanded = open?.key === key && open.id === route.id;
            const points = [route.start, route.end].filter(Boolean).join(' → ');
            const stop = route.nearestStop;
            const stopLabel = stop ? `${stop.name} · ${stop.distance_m}m` : null;
            const headways = [
              route.schedule?.weekday ? `평일 ${headwayText(route.schedule.weekday)} 간격` : null,
              route.schedule?.weekend ? `주말 ${headwayText(route.schedule.weekend)} 간격` : null,
            ].filter(Boolean);
            return (
              <View
                key={route.id}
                style={{
                  borderRadius: radius.card,
                  borderWidth: 1,
                  borderColor: colorAt('line.card'),
                  backgroundColor: colorAt('surface.card'),
                  overflow: 'hidden',
                }}
              >
                <Pressable
                  testID={`map-bus-route-${route.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={[
                    `${route.number}번 버스`,
                    route.type,
                    route.start,
                    route.end,
                    stop && `${stop.name}, ${stop.distance_m}미터`,
                    ...headways,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  accessibilityState={onRoutePress ? undefined : { expanded }}
                  aria-expanded={onRoutePress ? undefined : expanded}
                  onPress={() => {
                    if (onRoutePress) onRoutePress(route);
                    else setOpen(expanded ? null : { key, id: route.id });
                  }}
                  style={({ pressed }) => ({
                    minHeight: 64,
                    padding: space['3'],
                    gap: space['3'],
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
                  })}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: radius.inner,
                      justifyContent: 'center',
                      alignItems: 'center',
                      backgroundColor: colorAt('surface.selected'),
                    }}
                  >
                    <Icon name="bus" size={20} tone="brand.route" />
                  </View>
                  <View style={{ flex: 1, gap: space['1'] }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'baseline',
                        gap: space['2'],
                      }}
                    >
                      <AppText variant="headline" weight={700} tone="brand.route-ink">
                        {route.number}
                      </AppText>
                      {route.type ? (
                        <AppText variant="label" tone="ink.600">
                          {route.type}
                        </AppText>
                      ) : null}
                    </View>
                    {points ? <AppText tone="ink.900">{points}</AppText> : null}
                    {stopLabel ? (
                      <AppText variant="label" tone="ink.600">
                        {stopLabel}
                      </AppText>
                    ) : null}
                    {headways.length > 0 ? (
                      <AppText variant="label" tone="ink.600">
                        {headways.join(' · ')}
                      </AppText>
                    ) : null}
                  </View>
                  <Icon
                    size={20}
                    name={onRoutePress ? 'chevron-right' : expanded ? 'chevron-up' : 'chevron-down'}
                    tone="ink.600"
                  />
                </Pressable>
                {expanded ? <RouteStops route={route} /> : null}
              </View>
            );
          })
        : null}
    </View>
  );
}
