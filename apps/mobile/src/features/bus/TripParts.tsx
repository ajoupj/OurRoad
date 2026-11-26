import type { RouteStopsResponse, TransitPlan } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import type { Itinerary } from './itinerary.ts';

type Stop = RouteStopsResponse['stops'][number];
export type TripStep = 'start' | 'walk_to' | 'board' | 'ride' | 'walk_from' | 'end';
type Leg = 'walk' | 'bus' | null;

export function RouteBadge({ routeNo }: { routeNo: string }) {
  return (
    <View
      style={{
        paddingHorizontal: space['2'],
        paddingVertical: 2,
        borderRadius: 6,
        backgroundColor: colorAt('brand.route'),
      }}
    >
      <AppText variant="label" scaleRole="compact" weight={700} tone="ink.inverse">
        {routeNo}
      </AppText>
    </View>
  );
}

export function SegmentBar({ it, testID }: { it: Itinerary; testID?: string }) {
  const tr = it.transfer;
  const parts: { key: string; min: number; bus: boolean }[] = [
    { key: 'a', min: it.walkToMin, bus: false },
    { key: 'b', min: it.rideMin, bus: true },
    ...(tr
      ? [
          ...(tr.sameStop ? [] : [{ key: 't', min: tr.walkMin, bus: false }]),
          { key: 'd', min: tr.rideMin, bus: true },
        ]
      : []),
    { key: 'c', min: it.walkFromMin, bus: false },
  ];
  const label = tr
    ? t('itin.bar_transfer', {
        a: it.walkToMin,
        b: it.rideMin,
        t: tr.walkMin,
        d: tr.rideMin,
        c: it.walkFromMin,
      })
    : t('itin.bar', { a: it.walkToMin, b: it.rideMin, c: it.walkFromMin });
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={label}
      style={{ flexDirection: 'row', gap: 2, borderRadius: radius.pill, overflow: 'hidden' }}
    >
      {parts.map((p) => (
        <View
          key={p.key}
          style={{
            flexGrow: Math.max(p.min, tr ? 6 : 4),
            minWidth: 44,
            flexBasis: 0,
            minHeight: 24,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 2,
            backgroundColor: colorAt(p.bus ? 'brand.route' : 'surface.sunken'),
          }}
        >
          <Icon name={p.bus ? 'bus' : 'walk'} size={14} tone={p.bus ? 'ink.inverse' : 'ink.600'} />
          <AppText
            variant="caption"
            scaleRole="compact"
            weight={700}
            tone={p.bus ? 'ink.inverse' : 'ink.600'}
          >
            {t('itin.bar.min', { min: p.min })}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function Rail({ leg }: { leg: Leg }) {
  if (!leg) return <View style={{ flex: 1 }} />;
  return (
    <View
      style={{
        flex: 1,
        width: 0,
        borderLeftWidth: leg === 'bus' ? 4 : 3,
        borderStyle: leg === 'bus' ? 'solid' : 'dashed',
        borderColor: colorAt(leg === 'bus' ? 'brand.route' : 'line.control'),
      }}
    />
  );
}

function Dot(props: { icon?: IconName; bg: string; tone: string; small?: boolean }) {
  const d = props.small ? 12 : 30;
  return (
    <View
      style={{
        width: d,
        height: d,
        borderRadius: radius.pill,
        backgroundColor: colorAt(props.bg),
        borderWidth: props.small ? 2 : 0,
        borderColor: colorAt('brand.route'),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {props.icon ? <Icon name={props.icon} size={18} tone={props.tone} /> : null}
    </View>
  );
}

function Row(props: {
  above: Leg;
  below: Leg;
  dot: ReactNode;
  label: string;
  current?: boolean;
  testID?: string;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <View
      testID={props.testID}
      accessible
      accessibilityLabel={props.current ? `${props.label}, ${t('itin.current')}` : props.label}
      style={{
        flexDirection: 'row',
        gap: space['3'],
        minHeight: props.compact ? 36 : 56,
        paddingHorizontal: space['2'],
        borderRadius: radius.inner,
        backgroundColor: props.current ? colorAt('surface.selected') : undefined,
      }}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: 30, alignItems: 'center', alignSelf: 'stretch' }}
      >
        <Rail leg={props.above} />
        {props.dot}
        <Rail leg={props.below} />
      </View>
      <View
        style={{
          flex: 1,
          paddingVertical: props.compact ? space['1'] : space['3'],
          gap: space['1'],
          justifyContent: 'center',
        }}
      >
        {props.children}
        {props.current ? (
          <AppText variant="label" weight={700} tone="brand.route-ink">
            {t('itin.current')}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

export function TripTimeline(props: {
  plan: TransitPlan;
  stops: Stop[];
  it: Itinerary;
  originName: string;
  destinationName: string;
  arrival: { min: number; stops: number; lowFloor: boolean | null } | null;
  current: TripStep | null;
  seqNow?: number | null;
  testID?: string;
}) {
  const p = props.plan;
  const between = props.stops.filter(
    (s) => s.seq > p.board_station.seq && s.seq < p.alight_station.seq,
  );
  const [open, setOpen] = useState(between.length <= 8);
  const it = props.it;
  const walkTo = tSpeech('itin.walk_detail', { min: it.walkToMin, m: it.walkToM });
  const walkFrom = tSpeech('itin.walk_detail', { min: it.walkFromMin, m: it.walkFromM });
  const tr = it.transfer;
  const transferWalk = tr ? tSpeech('itin.walk_detail', { min: tr.walkMin, m: tr.walkM }) : null;
  const arrivalText = props.arrival
    ? props.arrival.stops === 0
      ? t('itin.arrival_here')
      : t('itin.arrival', { min: props.arrival.min, n: props.arrival.stops })
    : null;
  const ride = t('itin.ride', { min: it.rideMin, n: it.stops });
  const riding = props.current === 'ride';
  return (
    <View testID={props.testID}>
      <Row
        testID="itin-start"
        above={null}
        below="walk"
        current={props.current === 'start'}
        label={`${props.originName}, ${t('itin.badge.start')}`}
        dot={<Dot icon="map-marker" bg="brand.route" tone="ink.inverse" />}
      >
        <AppText weight={700}>{`${props.originName} `}</AppText>
      </Row>
      <Row
        testID="itin-walk-to"
        above="walk"
        below="walk"
        current={props.current === 'walk_to'}
        label={[
          t('itin.walk_to', { stop: p.board_station.name }),
          walkTo,
          it.walkToVerified ? null : tSpeech('itin.walk_unverified'),
          it.walkToPartly ? tSpeech('itin.walk_partly') : null,
        ]
          .filter(Boolean)
          .join(', ')}
        dot={<Dot icon="walk" bg="surface.sunken" tone="ink.600" />}
      >
        <AppText>{`${t('itin.walk_to', { stop: p.board_station.name })} `}</AppText>
        <AppText variant="label" tone="ink.600">
          {t('itin.walk_detail', { min: it.walkToMin, m: it.walkToM })}
        </AppText>
        {it.walkToVerified ? null : (
          <AppText variant="label" weight={700}>
            {t('itin.walk_unverified')}
          </AppText>
        )}
        {it.walkToPartly ? (
          <AppText variant="label" weight={700}>
            {t('itin.walk_partly')}
          </AppText>
        ) : null}
      </Row>
      <Row
        testID="itin-board"
        above="walk"
        below="bus"
        current={props.current === 'board'}
        label={[
          t('itin.board', { stop: p.board_station.name }),
          t('itin.route', { route: p.route_no }),
          arrivalText,
          props.arrival?.lowFloor ? t('bus.low_floor') : null,
          ride,
        ]
          .filter(Boolean)
          .join(', ')}
        dot={<Dot icon="bus" bg="brand.route" tone="ink.inverse" />}
      >
        <AppText weight={700}>{`${t('itin.board', { stop: p.board_station.name })} `}</AppText>
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space['2'] }}
        >
          <RouteBadge routeNo={p.route_no} />
          {arrivalText ? (
            <AppText testID="bus-board-arrival" weight={700} tone="brand.route">
              {`${arrivalText} `}
            </AppText>
          ) : null}
          {props.arrival?.lowFloor ? (
            <AppText variant="label" weight={700} tone="brand.route-ink">
              {`${t('bus.low_floor')} `}
            </AppText>
          ) : null}
        </View>
        <AppText variant="label" tone="ink.600">
          {ride}
        </AppText>
      </Row>
      {between.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: space['3'], paddingHorizontal: space['2'] }}>
          <View style={{ width: 30, alignItems: 'center' }}>
            <Rail leg="bus" />
          </View>
          <Pressable
            testID="itin-stops-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            aria-expanded={open}
            onPress={() => setOpen((v) => !v)}
            style={{
              minHeight: size['touch-min-android-dp'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: space['1'],
            }}
          >
            <AppText variant="label" weight={600} tone="ink.600">
              {t(open ? 'itin.stops.hide' : 'itin.stops.show', { n: between.length })}
            </AppText>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} tone="ink.600" />
          </Pressable>
        </View>
      ) : null}
      {open
        ? between.map((s) => {
            const here = riding && props.seqNow === s.seq;
            const passed =
              riding && props.seqNow !== null && props.seqNow !== undefined && s.seq < props.seqNow;
            return (
              <Row
                key={`${s.seq}-${s.station_id}`}
                compact
                above="bus"
                below="bus"
                current={here}
                label={s.name}
                dot={<Dot small bg={passed ? 'brand.route' : 'surface.card'} tone="ink.600" />}
              >
                <AppText variant="label" tone={passed ? 'ink.500' : 'ink.900'}>
                  {s.name}
                </AppText>
              </Row>
            );
          })
        : null}
      <Row
        testID="itin-alight"
        above="bus"
        below="walk"
        current={riding && props.seqNow === p.alight_station.seq}
        label={t('itin.alight', { stop: p.alight_station.name })}
        dot={<Dot icon="bus-stop" bg="ink.900" tone="ink.inverse" />}
      >
        <AppText weight={700}>{`${t('itin.alight', { stop: p.alight_station.name })} `}</AppText>
      </Row>
      {tr ? (
        <>
          <Row
            testID="itin-transfer"
            above="walk"
            below="walk"
            label={[
              tr.sameStop ? t('itin.transfer_same') : t('itin.transfer_walk', { stop: tr.toStop }),
              tr.sameStop ? null : transferWalk,
              tr.walkVerified ? null : tSpeech('itin.walk_unverified'),
            ]
              .filter(Boolean)
              .join(', ')}
            dot={<Dot icon="transit-transfer" bg="surface.sunken" tone="ink.600" />}
          >
            <AppText>
              {`${tr.sameStop ? t('itin.transfer_same') : t('itin.transfer_walk', { stop: tr.toStop })} `}
            </AppText>
            {tr.sameStop ? null : (
              <AppText variant="label" tone="ink.600">
                {t('itin.walk_detail', { min: tr.walkMin, m: tr.walkM })}
              </AppText>
            )}
            {tr.walkVerified ? null : (
              <AppText variant="label" weight={700}>
                {t('itin.walk_unverified')}
              </AppText>
            )}
          </Row>
          <Row
            testID="itin-board-2"
            above="walk"
            below="bus"
            label={[
              t('itin.board', { stop: tr.toStop }),
              t('itin.route', { route: tr.routeNo }),
              t('itin.ride', { min: tr.rideMin, n: tr.stops }),
            ].join(', ')}
            dot={<Dot icon="bus" bg="brand.route" tone="ink.inverse" />}
          >
            <AppText weight={700}>{`${t('itin.board', { stop: tr.toStop })} `}</AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
              <RouteBadge routeNo={tr.routeNo} />
              <AppText variant="label" weight={700} tone="ink.600">
                {t('itin.transfer_badge')}
              </AppText>
            </View>
            <AppText variant="label" tone="ink.600">
              {t('itin.ride', { min: tr.rideMin, n: tr.stops })}
            </AppText>
          </Row>
          <Row
            testID="itin-alight-2"
            above="bus"
            below="walk"
            label={t('itin.alight', { stop: tr.alightStop })}
            dot={<Dot icon="bus-stop" bg="ink.900" tone="ink.inverse" />}
          >
            <AppText weight={700}>{`${t('itin.alight', { stop: tr.alightStop })} `}</AppText>
          </Row>
        </>
      ) : null}
      <Row
        testID="itin-walk-from"
        above="walk"
        below="walk"
        current={props.current === 'walk_from'}
        label={[
          t('itin.walk_from', { place: props.destinationName }),
          walkFrom,
          it.walkFromVerified ? null : tSpeech('itin.walk_unverified'),
          it.walkFromPartly ? tSpeech('itin.walk_partly') : null,
        ]
          .filter(Boolean)
          .join(', ')}
        dot={<Dot icon="walk" bg="surface.sunken" tone="ink.600" />}
      >
        <AppText>{`${t('itin.walk_from', { place: props.destinationName })} `}</AppText>
        <AppText variant="label" tone="ink.600">
          {t('itin.walk_detail', { min: it.walkFromMin, m: it.walkFromM })}
        </AppText>
        {it.walkFromVerified ? null : (
          <AppText variant="label" weight={700}>
            {t('itin.walk_unverified')}
          </AppText>
        )}
        {it.walkFromPartly ? (
          <AppText variant="label" weight={700}>
            {t('itin.walk_partly')}
          </AppText>
        ) : null}
      </Row>
      <Row
        testID="itin-end"
        above="walk"
        below={null}
        current={props.current === 'end'}
        label={`${props.destinationName}, ${t('itin.badge.end')}`}
        dot={<Dot icon="flag-checkered" bg="ink.900" tone="ink.inverse" />}
      >
        <AppText weight={700}>{`${props.destinationName} `}</AppText>
      </Row>
    </View>
  );
}
