import type {
  ConstraintKey,
  FacilityInterest,
  RouteFacilityItem,
  RouteLevel,
  WalkRoute,
} from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button, useIsLargeLayout } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { ApiError } from '../../api/client.ts';
import { announce } from '../../platform/a11y.ts';
import { tripStore } from '../search/stores.ts';
import { facilityFocus, useFacilityFocus } from './focus.ts';
import { RoadviewPhoto } from './Roadview.tsx';
import {
  accessBadges,
  buildFacilitiesRequest,
  chips,
  mergeStops,
  positionText,
  rowSpeech,
  statusText,
  summaryText,
  typeName,
} from './present.ts';
import { facilitySession, fetchFacilities, requestKey } from './session.ts';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; items: RouteFacilityItem[] }
  | { kind: 'error'; reason: 'offline' | 'failed' };

export function FacilitiesPanel(props: {
  route: WalkRoute;
  interests: readonly FacilityInterest[];
  constraints: readonly ConstraintKey[];
  level?: RouteLevel;
}) {
  const { route, interests, constraints, level } = props;
  const large = useIsLargeLayout();
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<FacilityInterest | 'ALL'>('ALL');
  const body = useMemo(
    () => buildFacilitiesRequest(route, interests, constraints, level),
    [route, interests, constraints, level],
  );
  const key = requestKey(body);
  const [result, setResult] = useState<{ key: string; load: Load } | null>(null);
  const cached = facilitySession.get(key);
  const noInterest = body.interests.length === 0;
  const load: Load = cached
    ? { kind: 'ready', items: cached.items }
    : result?.key === `${key}:${attempt}`
      ? result.load
      : { kind: 'loading' };

  useEffect(() => {
    if (noInterest) {
      announce(t('fac.no_interest'));
      return undefined;
    }
    const hit = facilitySession.get(key);
    if (hit) {
      announce(summaryText(hit.items));
      return undefined;
    }
    let alive = true;
    const k = `${key}:${attempt}`;
    fetchFacilities(body).then(
      (res) => {
        facilitySession.put(key, res);
        if (!alive) return;
        setResult({ key: k, load: { kind: 'ready', items: res.items } });
        announce(summaryText(res.items));
      },
      (e: unknown) => {
        if (!alive) return;
        const reason = e instanceof ApiError && e.slug === 'network' ? 'offline' : 'failed';
        setResult({ key: k, load: { kind: 'error', reason } });
        announce(t('fac.failed'));
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, noInterest]);

  if (noInterest) {
    return (
      <View testID="facilities-no-interest" style={{ gap: space['3'] }}>
        <AppText>{t('fac.no_interest')}</AppText>
        <Button
          testID="facilities-go-settings"
          label={t('fac.go_settings')}
          onPress={() => router.push('/onboarding/facilities?mode=edit')}
        />
      </View>
    );
  }
  if (load.kind === 'loading') {
    return (
      <AppText testID="facilities-loading" tone="ink.600">
        {t('fac.loading')}
      </AppText>
    );
  }
  if (load.kind === 'error') {
    return (
      <View testID="facilities-error" style={{ gap: space['3'] }}>
        <AppText accessibilityRole="alert">{t('fac.failed')}</AppText>
        <Button
          testID="facilities-retry"
          label={t('fac.retry')}
          onPress={() => setAttempt((n) => n + 1)}
        />
      </View>
    );
  }

  const items = mergeStops(load.items);
  const shown = filter === 'ALL' ? items : items.filter((i) => i.interest === filter);
  return (
    <View testID="facilities-ready" style={{ gap: space['4'] }}>
      {items.length === 0 ? (
        <AppText testID="facilities-summary" accessibilityLiveRegion="polite">
          {t('fac.none')}
        </AppText>
      ) : null}
      {items.length > 0 ? (
        <>
          <View
            testID="facilities-chips"
            accessibilityRole="tablist"
            accessibilityLabel={`${t('fac.chips')}, ${t('fac.scope_note')}`}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}
          >
            {chips(items, body.interests).map((c) => {
              const selected = c.key === filter;
              return (
                <Pressable
                  key={c.key}
                  testID={`facilities-chip-${c.key}`}
                  accessibilityRole="tab"
                  accessibilityLabel={c.speech}
                  accessibilityState={{ selected }}
                  aria-selected={selected}
                  onPress={() => setFilter(c.key)}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: space['4'],
                    justifyContent: 'center',
                    borderRadius: radius.control,
                    borderWidth: selected ? 2 : 1,
                    borderColor: colorAt(selected ? 'brand.route' : 'line.control'),
                    backgroundColor: colorAt(selected ? 'surface.card' : 'surface.chip'),
                  }}
                >
                  <AppText variant="label" weight={selected ? 700 : 500}>
                    {c.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <FocusSync items={shown} />
          <View
            testID="facilities-list"
            accessibilityRole="list"
            accessibilityLabel={t('fac.list')}
            style={{ gap: space['2'] }}
          >
            {shown.map((item, i) => (
              <FacilityRow
                key={item.facility_id}
                item={item}
                large={large}
                position={t('fac.row.position', { n: shown.length, i: i + 1 })}
              />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

function FocusSync(props: { items: RouteFacilityItem[] }) {
  const key = props.items.map((i) => i.facility_id).join(',');
  const { items } = props;
  useEffect(() => {
    facilityFocus.setItems(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => facilityFocus.reset(), []);
  return null;
}

function FacilityRow(props: { item: RouteFacilityItem; position: string; large: boolean }) {
  const { item } = props;
  const pos = positionText(item);
  const badges = accessBadges(item);
  const { selectedId } = useFacilityFocus();
  const selected = selectedId === item.facility_id;
  return (
    <View
      style={{
        borderRadius: radius.card,
        borderWidth: selected ? 2 : 1,
        borderColor: colorAt(selected ? 'brand.route' : 'line.card'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <Pressable
        testID={`facility-row-${item.facility_id}`}
        accessibilityRole="button"
        accessibilityLabel={`${rowSpeech(item)}, ${props.position}`}
        accessibilityState={{ selected }}
        onPress={() => {
          facilityFocus.select(selected ? null : item.facility_id);
          if (!selected) announce(t('fac.row.focused', { name: item.name }));
        }}
        style={{ minHeight: 48, padding: space['4'], gap: space['1'] }}
      >
        <AppText variant="headline">{`${item.name}, ${typeName(item)}`}</AppText>
        <AppText tone="ink.600">{pos.screen}</AppText>
        <AppText tone="ink.600">
          {[...badges, statusText(item).screen].join(', ')}
          {item.is_demo ? `, ${t('fac.demo')}` : ''}
        </AppText>
      </Pressable>
      {selected ? (
        <View style={{ paddingHorizontal: space['4'] }}>
          <RoadviewPhoto
            testID={`facility-roadview-${item.facility_id}`}
            lat={item.lat}
            lng={item.lng}
          />
        </View>
      ) : null}
      {selected ? (
        <View
          style={{
            flexDirection: props.large ? 'column' : 'row',
            gap: space['2'],
            paddingHorizontal: space['4'],
            paddingBottom: space['4'],
          }}
        >
          <View style={props.large ? undefined : { flex: 1 }}>
            <Button
              testID={`facility-detail-${item.facility_id}`}
              variant="secondary"
              label={t('fac.row.detail')}
              onPress={() =>
                router.push(`/routes/facility/${encodeURIComponent(item.facility_id)}`)
              }
            />
          </View>
          <View style={props.large ? undefined : { flex: 1 }}>
            <Button
              testID={`facility-go-${item.facility_id}`}
              label={t('fac.detail.directions')}
              onPress={() => {
                tripStore.setField('destination', {
                  kind: 'place',
                  name: item.name,
                  lat: item.lat,
                  lng: item.lng,
                });
                announce(`${t('trip.destination')}, ${item.name}`);
              }}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
