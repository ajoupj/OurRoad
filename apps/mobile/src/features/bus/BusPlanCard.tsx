import type { TransitPlan } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { itinerary } from './itinerary.ts';

type PlanStep = {
  id: string;
  icon: IconName;
  title: string;
  detail?: string;
};

export function BusPlanCard({
  plan,
  lowFloorOnly,
  onSelect,
}: {
  plan: TransitPlan;
  lowFloorOnly: boolean;
  onSelect: (plan: TransitPlan) => void;
}) {
  const it = itinerary(plan, null);
  const tr = plan.transfer;
  const walkMin = it.walkToMin + it.walkFromMin + (it.transfer?.walkMin ?? 0);
  const summary = { walk: walkMin, transfers: tr ? 1 : 0 };
  const rideSteps = (leg: TransitPlan | NonNullable<TransitPlan['transfer']>): PlanStep[] => [
    {
      id: `board-${leg.route_id}`,
      icon: 'bus',
      title: t('transit.compare.bus_board', { route: leg.route_no }),
      detail: [
        t('transit.compare.board', { stop: leg.board_station.name }),
        leg.direction_name
          ? t('transit.compare.direction', { direction: leg.direction_name })
          : null,
        t('bus.options.ride', { n: leg.stops_count, min: leg.est_ride_min }),
      ]
        .filter(Boolean)
        .join(' · '),
    },
    {
      id: `alight-${leg.route_id}`,
      icon: 'map-marker-down',
      title: t('transit.compare.alight', { stop: leg.alight_station.name }),
    },
  ];
  const steps: PlanStep[] = [];
  if (it.walkToMin > 0) {
    steps.push({
      id: 'walk-first',
      icon: 'walk',
      title: t('transit.compare.walk_to_stop', {
        stop: plan.board_station.name,
        min: it.walkToMin,
      }),
      detail: !it.walkToVerified
        ? t('itin.walk_unverified')
        : it.walkToPartly
          ? t('itin.walk_partly')
          : undefined,
    });
  }
  steps.push(...rideSteps(plan));
  if (tr && it.transfer) {
    steps.push({
      id: 'transfer',
      icon: 'transit-transfer',
      title: it.transfer.sameStop
        ? t('itin.transfer_same')
        : t('transit.compare.walk_to_stop', { stop: it.transfer.toStop, min: it.transfer.walkMin }),
      detail: it.transfer.walkVerified ? undefined : t('itin.walk_unverified'),
    });
    steps.push(...rideSteps(tr));
  }
  steps.push({
    id: 'walk-last',
    icon: it.walkFromMin > 0 ? 'walk' : 'flag-checkered',
    title:
      it.walkFromMin > 0
        ? t('transit.compare.walk_to_destination', { min: it.walkFromMin })
        : t('transit.compare.at_destination'),
    detail: !it.walkFromVerified
      ? t('itin.walk_unverified')
      : it.walkFromPartly
        ? t('itin.walk_partly')
        : undefined,
  });
  const accessKey = plan.access_status
    ? 'bus.options.access_none'
    : plan.access_walk?.status === 'PARTLY_UNVERIFIED'
      ? 'bus.options.access_partly'
      : 'bus.options.access_ok';
  const accessTag = plan.access_status
    ? t('bus.tag.access_none')
    : plan.access_walk?.status === 'PARTLY_UNVERIFIED'
      ? t('bus.tag.access_partly')
      : null;
  const speech = [
    t('itin.total', { min: it.totalMin }),
    t('transit.compare.wait_excluded'),
    tSpeech('transit.compare.summary', summary),
    ...steps.flatMap(({ title, detail }) => [title, detail]),
    tSpeech(accessKey),
    lowFloorOnly ? t('bus.low_floor') : null,
    `${t('bus.options.select')} ${plan.route_no}`,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      testID={`bus-plan-${plan.plan_id}`}
      accessibilityRole="button"
      accessibilityLabel={speech}
      onPress={() => onSelect(plan)}
      style={({ pressed }) => ({
        gap: space['2'],
        padding: space['4'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'baseline',
            gap: space['2'],
            flexWrap: 'wrap',
          }}
        >
          <AppText variant="figure">{t('itin.total', { min: it.totalMin })}</AppText>
          <AppText variant="label" tone="ink.600">
            {t('transit.compare.wait_excluded')}
          </AppText>
        </View>
        {accessTag ? (
          <View
            testID={`bus-plan-access-${plan.plan_id}`}
            style={{
              paddingHorizontal: space['2'],
              paddingVertical: 2,
              borderRadius: radius.pill,
              backgroundColor: colorAt(
                plan.access_status ? 'status.danger-bg' : 'route.unverified-band',
              ),
            }}
          >
            <AppText
              variant="label"
              weight={700}
              tone={plan.access_status ? 'status.danger' : 'brand.route-ink'}
            >
              {accessTag}
            </AppText>
          </View>
        ) : null}
        <Icon name="chevron-right" size={22} tone="ink.500" />
      </View>
      <AppText tone="ink.600">{t('transit.compare.summary', summary)}</AppText>
      {lowFloorOnly ? (
        <AppText variant="label" weight={700} tone="brand.route-ink">
          {t('bus.low_floor')}
        </AppText>
      ) : null}
      <View
        testID={`bus-plan-routes-${plan.plan_id}`}
        style={{
          gap: space['2'],
          borderTopWidth: 1,
          borderTopColor: colorAt('line.divider'),
          paddingTop: space['3'],
        }}
      >
        {steps.map(({ id, icon, title, detail }) => (
          <View
            key={id}
            testID={`bus-plan-step-${id}`}
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space['2'] }}
          >
            <Icon name={icon} size={20} tone={icon === 'bus' ? 'brand.route' : 'ink.600'} />
            <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
              <AppText weight={icon === 'bus' ? 700 : 600}>{title}</AppText>
              {detail ? (
                <AppText variant="label" tone="ink.600">
                  {detail}
                </AppText>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </Pressable>
  );
}
