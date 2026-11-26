import type { ConstraintKey, NoRouteReason, PreferenceKey, WalkRoute } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import {
  mapRouteCandidateTone,
  mapRouteConditionColor,
  type LatLng,
  type MapRouteConditionKind,
  type MapScene,
} from '@modu/ui/map';
import { AppText, Button, useColorAt, useColorMode } from '@modu/ui/native';
import { Pressable, View } from 'react-native';
import type { RouteProfileChoice } from '../settings/schema.ts';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { ConditionSymbol } from '../../ui/ConditionSymbol.tsx';
import { choiceTabIndex, tablistKeys } from '../../ui/web-choice-keys.ts';
import { EnvChips } from './EnvChips.tsx';
import { ProfileIcon, withRo } from './RouteProfileChoices.tsx';
import { callMobilityCenter, mobilityCenterAt } from '../region/mobility-center.ts';
import {
  cardSpeech,
  candidateName,
  cautionsPhrase,
  conditionsMayHelp,
  envChips,
  fieldChecked,
  envSpeech,
  isPartly,
  isRelaxed,
  durationPhrase,
  distancePhrase,
  violationsPhrase,
  NO_ROUTE_REASON_KEY,
  routeProfiles,
} from './present.ts';

export type RouteTab = 'info' | 'facilities';

export function ActiveRouteProfile(props: { profile: RouteProfileChoice; onChange: () => void }) {
  const colorAt = useColorAt();
  const name = t(`route.profile.${props.profile}`);
  const applied = t('profile.applied', { name_ro: withRo(name) });
  return (
    <Pressable
      testID="route-profile-change"
      accessibilityRole="button"
      accessibilityLabel={`${applied}, ${t('profile.change.speech')}`}
      onPress={props.onChange}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: size['touch-min-android-dp'],
        paddingVertical: space['1'],
        gap: space['2'],
        borderRadius: radius.inner,
        backgroundColor: pressed ? colorAt('surface.sunken') : 'transparent',
      })}
    >
      <ProfileIcon profile={props.profile} />
      <AppText variant="label" weight={700} style={{ flex: 1, minWidth: 0 }}>
        {applied}
      </AppText>
      <AppText variant="label" tone="brand.route-ink">
        {t('profile.change')}
      </AppText>
      <Icon name="chevron-right" size={16} tone="brand.route-ink" />
    </Pressable>
  );
}

const ROUTE_CONDITION_SYMBOL = {
  SHADE: 'PREFER_SHADE',
  GREEN: 'PREFER_GREEN',
  STAIRS: 'AVOID_STAIRS',
  STEEP_SLOPE: 'AVOID_STEEP_SLOPE',
  NARROW: 'AVOID_NARROW',
  KERB: 'AVOID_KERB',
} as const;

export function RouteConditionLegend({
  conditions,
  blocked,
}: {
  conditions: MapScene['routeConditions'];
  blocked?: MapScene['blocked'];
}) {
  const mode = useColorMode();
  const knownHazards = ['STAIRS', 'STEEP_SLOPE', 'NARROW', 'KERB'] as const;
  const kinds = new Set<MapRouteConditionKind | (typeof knownHazards)[number]>(
    conditions?.map(({ kind }) => kind),
  );
  for (const hazard of knownHazards) {
    if (blocked?.some(({ onRoute, kind }) => onRoute && kind === hazard)) kinds.add(hazard);
  }
  if (!kinds.size) return null;
  return (
    <View
      testID="route-condition-legend"
      style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space['3'], rowGap: space['1'] }}
    >
      {(['SHADE', 'GREEN', ...knownHazards, 'CROSSING'] as const)
        .filter((kind) => kinds.has(kind))
        .map((kind) => (
          <View
            key={kind}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space['1'],
              maxWidth: '100%',
            }}
          >
            {kind === 'CROSSING' ? (
              <View
                aria-hidden
                style={{
                  flexDirection: 'row',
                  gap: space['1'],
                  padding: 2,
                  borderRadius: radius.pill,
                  backgroundColor: colorAt('surface.sunken', mode),
                }}
              >
                {[0, 1, 2].map((dot) => (
                  <View
                    key={dot}
                    style={{
                      width: 4,
                      height: 4,
                      borderRadius: radius.pill,
                      backgroundColor: mapRouteConditionColor(kind, mode),
                    }}
                  />
                ))}
              </View>
            ) : (
              <ConditionSymbol condition={ROUTE_CONDITION_SYMBOL[kind]} size={18} />
            )}
            <AppText variant="label" tone="ink.600" style={{ flexShrink: 1 }}>
              {kind === 'SHADE' || kind === 'GREEN' || kind === 'CROSSING'
                ? t(`route.condition.${kind}`)
                : t(`cond.short.${ROUTE_CONDITION_SYMBOL[kind]}`)}
            </AppText>
          </View>
        ))}
    </View>
  );
}

export function RouteTabs(props: {
  value: RouteTab;
  onChange: (tab: RouteTab) => void;
  facilitiesDisabled: boolean;
}) {
  const colorAt = useColorAt();
  const tabs: { value: RouteTab; label: string; icon: IconName; disabled: boolean }[] = [
    { value: 'info', label: t('route.tab.info'), icon: 'map-marker-path', disabled: false },
    {
      value: 'facilities',
      label: t('route.tab.facilities'),
      icon: 'map-marker-outline',
      disabled: props.facilitiesDisabled,
    },
  ];
  return (
    <View
      testID="route-tabs"
      accessibilityRole="tablist"
      {...tablistKeys}
      style={{
        flexDirection: 'row',
        gap: space['1'],
        padding: space['1'],
        borderRadius: radius.control,
        backgroundColor: colorAt('surface.chip'),
      }}
    >
      {tabs.map((tab, i) => {
        const selected = tab.value === props.value;
        const tone = selected ? 'brand.route-ink' : 'ink.600';
        return (
          <Pressable
            key={tab.value}
            testID={`route-tab-${tab.value}`}
            accessibilityRole="tab"
            accessibilityLabel={`${tab.label}, ${t('route.tab.position', { n: tabs.length, i: i + 1 })}`}
            accessibilityState={{ selected, disabled: tab.disabled }}
            aria-selected={selected}
            aria-disabled={tab.disabled}
            {...choiceTabIndex(selected)}
            disabled={tab.disabled}
            onPress={() => props.onChange(tab.value)}
            style={({ pressed }) => ({
              flex: 1,
              minWidth: 0,
              minHeight: size['touch-min-android-dp'],
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: space['1'],
              paddingHorizontal: space['2'],
              paddingVertical: space['1'],
              borderRadius: radius.inner,
              backgroundColor: colorAt(
                pressed ? 'surface.selected' : selected ? 'surface.card' : 'surface.chip',
              ),
              borderWidth: 1,
              borderColor: selected ? colorAt('line.card') : 'transparent',
            })}
          >
            <Icon name={tab.icon} size={18} tone={tone} />
            <AppText
              variant="label"
              weight={selected ? 700 : 500}
              tone={tone}
              style={{ textAlign: 'center', flexShrink: 1, minWidth: 0 }}
            >
              {tab.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function RouteCard(props: {
  route: WalkRoute;
  routeProfile: RouteProfileChoice;
  total: number;
  selected: boolean;
  constraints: readonly ConstraintKey[];
  preferences?: readonly PreferenceKey[];
  today?: string;
  compact?: boolean;
  onSelect: () => void;
  onFocus?: () => void;
}) {
  const colorAt = useColorAt();
  const { route: r } = props;
  const profiles = routeProfiles(r);
  const profile = profiles[0];
  const candidateTone = mapRouteCandidateTone(r.rank);
  const mappedRestPlaces = r.mapped_rest_place_count ?? 0;
  const env = props.today ? envChips(r.environment, props.preferences ?? [], props.today) : null;
  const violations = violationsPhrase(r);
  const cautions = cautionsPhrase(r);
  return (
    <Pressable
      testID={`route-card-${r.rank}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected }}
      aria-checked={props.selected}
      {...choiceTabIndex(props.selected)}
      accessibilityLabel={cardSpeech(
        r,
        props.total,
        props.constraints,
        env ? envSpeech(env) : null,
        props.routeProfile,
      )}
      onPress={props.onSelect}
      onFocus={
        props.onFocus ??
        ((event) => {
          const element = event.currentTarget as unknown as HTMLElement | null;
          element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        })
      }
      style={({ pressed }) => ({
        flexGrow: 1,
        minWidth: 0,
        padding: props.compact ? space['3'] : space['4'],
        gap: space['2'],
        borderRadius: radius.card,
        borderWidth: 2,
        borderColor: colorAt(props.selected ? candidateTone : 'line.card'),
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <ProfileIcon profile={profile ?? 'DEFAULT'} />
        <AppText variant="headline" weight={700} style={{ flex: 1, minWidth: 0 }}>
          {candidateName(r).screen}
        </AppText>
        <View
          aria-hidden
          style={{
            width: 18,
            height: 4,
            borderRadius: radius.pill,
            backgroundColor: colorAt(candidateTone),
          }}
        />
        {props.selected ? <Icon name="check-circle" size={18} tone={candidateTone} /> : null}
      </View>
      {profiles.includes('REST') && mappedRestPlaces > 0 ? (
        <AppText variant="label" tone="ink.600">
          {t('route.profile.mapped_rest_places', { n: mappedRestPlaces })}
        </AppText>
      ) : null}
      <View
        style={{ flexDirection: 'row', alignItems: 'baseline', gap: space['1'], flexWrap: 'wrap' }}
      >
        <AppText
          variant={props.compact ? 'headline' : 'figure'}
          testID={`route-time-${r.rank}`}
          style={{ flexShrink: 1 }}
        >
          {durationPhrase(r.duration_s).screen}
        </AppText>
        <AppText tone="ink.600" weight={600} style={{ fontVariant: ['tabular-nums'] }}>
          {distancePhrase(r.distance_m).screen}
        </AppText>
      </View>
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'], flexWrap: 'wrap' }}
      >
        <RouteTags route={r} />
      </View>
      {violations ? (
        <AppText
          testID={`route-violations-${r.rank}`}
          variant="label"
          weight={700}
          tone="status.danger"
        >
          {violations.screen}
        </AppText>
      ) : null}
      {cautions ? (
        <AppText
          testID={`route-cautions-${r.rank}`}
          variant="label"
          weight={700}
          tone="status.danger"
        >
          {cautions.screen}
        </AppText>
      ) : null}
      {env ? <EnvChips testID={`route-env-${r.rank}`} chips={env.chips} label={env.label} /> : null}
    </Pressable>
  );
}

function RouteTags(props: { route: WalkRoute }) {
  const colorAt = useColorAt();
  const r = props.route;
  const tags: { id: string; icon: IconName; label: string; fg: string; bg: string }[] = [];
  if (r.status === 'CONDITIONS_MET')
    tags.push({
      id: `route-met-${r.rank}`,
      icon: 'check',
      label: t('route.tag.met'),
      fg: 'brand.teal',
      bg: 'brand.teal-bg',
    });
  if (isPartly(r))
    tags.push({
      id: `route-partly-${r.rank}`,
      icon: 'help-circle-outline',
      label: t('route.tag.unverified'),
      fg: 'brand.route-ink',
      bg: 'route.unverified-band',
    });
  if (isRelaxed(r))
    tags.push({
      id: `route-relaxed-${r.rank}`,
      icon: 'alert-outline',
      label: t('route.tag.relaxed'),
      fg: 'status.danger',
      bg: 'status.danger-bg',
    });
  if (r.report_flags.length)
    tags.push({
      id: `route-report-${r.rank}`,
      icon: 'bullhorn-outline',
      label: t('route.tag.report'),
      fg: 'status.info-ink',
      bg: 'status.info-bg',
    });
  return (
    <>
      {tags.map((g) => (
        <View
          key={g.id}
          testID={g.id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space['1'],
            maxWidth: '100%',
            paddingHorizontal: space['2'],
            paddingVertical: 2,
            borderRadius: radius.pill,
            backgroundColor: colorAt(g.bg),
          }}
        >
          <Icon name={g.icon} size={16} tone={g.fg} />
          <AppText variant="label" weight={700} tone={g.fg} style={{ flexShrink: 1, minWidth: 0 }}>
            {g.label}
          </AppText>
        </View>
      ))}
    </>
  );
}

export function ToolTile(props: {
  testID: string;
  icon: IconName;
  label: string;
  speech?: string;
  wide?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.speech ? `${props.label}, ${props.speech}` : props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: props.wide ? '45%' : '22%',
        minHeight: 72,
        borderRadius: radius.card,
        alignItems: 'center',
        justifyContent: 'center',
        gap: space['1'],
        padding: space['2'],
        backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.sunken'),
        opacity: props.disabled ? 0.5 : 1,
      })}
    >
      <Icon name={props.icon} size={24} tone="ink.900" />
      <AppText variant="label" weight={600} style={{ textAlign: 'center' }}>
        {props.label}
      </AppText>
    </Pressable>
  );
}

export function SegmentList(props: {
  route: WalkRoute;
  open: boolean;
  onToggle: () => void;
  onOpenSegment: (edgeGroupId: string) => void;
}) {
  const segments = props.route.segment_attributes.filter(
    (s): s is typeof s & { edge_group_id: string } => s.edge_group_id !== null,
  );
  if (segments.length === 0) return null;
  return (
    <View style={{ gap: space['2'] }}>
      <Button
        testID="toggle-segments"
        variant="secondary"
        label={t(props.open ? 'route.field_checked.close' : 'route.field_checked.open')}
        onPress={props.onToggle}
      />
      {props.open ? (
        <View testID="segment-list" style={{ gap: space['1'] }}>
          <AppText variant="headline" accessibilityRole="header">
            {t('route.segments.title')}
          </AppText>
          {segments.map((s, i) => {
            const name = s.name ?? t('route.segment.unnamed', { n: i + 1 });
            const date = s.verified_at
              ? t(
                  fieldChecked(s.source_types)
                    ? 'route.field_checked_day'
                    : 'route.data_checked_day',
                  {
                    date: s.verified_at,
                  },
                )
              : null;
            return (
              <Pressable
                key={s.edge_group_id}
                testID={`segment-row-${s.edge_group_id}`}
                accessibilityRole="button"
                accessibilityLabel={[name, date].filter(Boolean).join(', ')}
                onPress={() => props.onOpenSegment(s.edge_group_id)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  padding: space['3'],
                  borderBottomWidth: 1,
                  borderBottomColor: colorAt('line.divider'),
                  backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
                })}
              >
                <AppText variant="headline">{name}</AppText>
                {date ? <AppText tone="ink.600">{date}</AppText> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function NoRouteView(props: {
  reason: NoRouteReason;
  origin?: LatLng | null;
  onFindBus: () => void;
  onChangeConditions: () => void;
  onChangeProfile: () => void;
  onTryBasic: () => void;
}) {
  const profileUnavailable = props.reason === 'PROFILE_UNAVAILABLE';
  return (
    <View testID="no-route" style={{ gap: space['3'] }}>
      <AppText variant="title" accessibilityRole="header" testID="no-route-title">
        {t('route.no_route.title')}
      </AppText>
      <AppText testID="no-route-reason">{t(NO_ROUTE_REASON_KEY[props.reason])}</AppText>
      {profileUnavailable ? (
        <>
          <Button
            testID="route-try-basic"
            label={t('route.no_route.try_basic')}
            onPress={props.onTryBasic}
          />
          <Button
            testID="route-profile-change"
            variant="secondary"
            label={t('route.profile.change')}
            onPress={props.onChangeProfile}
          />
        </>
      ) : null}
      <Button
        testID="find-bus"
        label={t('route.no_route.find_bus')}
        variant={profileUnavailable ? 'secondary' : 'primary'}
        onPress={props.onFindBus}
      />
      {conditionsMayHelp(props.reason) ? (
        <Button
          testID="change-conditions"
          variant="secondary"
          label={t('route.no_route.change_conditions')}
          onPress={props.onChangeConditions}
        />
      ) : null}
      <MobilityCallButton origin={props.origin} />
    </View>
  );
}

export function MobilityCallButton(props: { testID?: string; origin?: LatLng | null }) {
  const m = mobilityCenterAt(props.origin);
  const label = m.region === 'jinju' ? 'route.mobility_call_jinju' : 'route.mobility_call';
  const p = { name: m.name, phone: m.phone, n: m.wheelchairVehicles, date: m.referenceDate };
  const button = (
    <Button
      testID={props.testID ?? 'mobility-call'}
      variant="secondary"
      label={t(label, p)}
      labelSuffix={tSpeech(label, p)}
      onPress={() => callMobilityCenter(m.phone)}
    />
  );
  return m.region === 'jinju' ? (
    <View style={{ gap: space['1'] }}>
      {button}
      <AppText variant="label" tone="ink.600" aria-hidden>
        {t('route.mobility_call_jinju_note')}
      </AppText>
    </View>
  ) : (
    button
  );
}

export function SlopeStrip(props: { route: WalkRoute }) {
  const segs = props.route.segment_attributes
    .map((s, i) => ({
      name: s.name ?? t('route.segment.unnamed', { n: i + 1 }),
      v: s.max_abs_slope_pct,
    }))
    .filter((s): s is { name: string; v: number } => s.v !== null);
  if (segs.length < 2) return null;
  const maxIdx = segs.reduce((best, s, i) => (s.v > segs[best]!.v ? i : best), 0);
  const top = segs[maxIdx]!;
  const v = Math.round(top.v * 10) / 10;
  const maxScreen = t('route.slope.max', { name: top.name, v });
  const maxSpeech = tSpeech('route.slope.max', { name: top.name, v });
  return (
    <View
      testID="slope-strip"
      accessible
      accessibilityLabel={t('route.slope.speech', { n: segs.length, max: maxSpeech })}
      style={{
        padding: space['4'],
        gap: space['2'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <Icon name="slope-uphill" size={20} tone="ink.600" />
        <AppText variant="label" weight={700} tone="ink.600" style={{ flex: 1 }}>
          {t('route.slope.title')}
        </AppText>
        <AppText variant="label" tone="ink.600" scaleRole="compact">
          {t('route.slope.order')}
        </AppText>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 44 }}>
        {segs.map((s, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: Math.max(4, Math.min(44, (s.v / 10) * 44)),
              borderTopLeftRadius: 3,
              borderTopRightRadius: 3,
              backgroundColor: colorAt(i === maxIdx ? 'brand.coral-deep' : 'line.control'),
            }}
          />
        ))}
      </View>
      <AppText testID="slope-strip-max" weight={600}>
        {maxScreen}
      </AppText>
    </View>
  );
}
