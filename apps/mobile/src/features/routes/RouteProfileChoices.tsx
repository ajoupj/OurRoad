import { WALK_ROUTE_PROFILES, type ConstraintKey, type PreferenceKey } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { radius, size, space } from '@modu/ui';
import { AppText, useColorAt, useIsLargeLayout, useLayoutScale } from '@modu/ui/native';
import type { ReactNode } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import {
  CONDITION_SYMBOL,
  FASTEST_SYMBOL,
  SHORTEST_SYMBOL,
  SymbolIcon,
  type ConditionKey,
  type SymbolSpec,
} from '../../ui/ConditionSymbol.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { choiceTabIndex, radioGroupKeys } from '../../ui/web-choice-keys.ts';
import type { RouteProfileChoice } from '../settings/schema.ts';

export interface CustomConditions {
  constraints: readonly ConstraintKey[];
  preferences: readonly PreferenceKey[];
}

export const PROFILE_ICONS = {
  DEFAULT: 'transit-connection-variant',
  MOBILITY: 'shoe-print',
  SAFETY: 'shield-check-outline',
  COMFORT: 'forest-outline',
  REST: 'sofa-single-outline',
  CUSTOM: 'tune-variant',
} satisfies Record<RouteProfileChoice, IconName>;

const PROFILE_TONES = {
  DEFAULT: ['brand.navy', 'surface.sunken'],
  MOBILITY: ['brand.route', 'surface.selected'],
  SAFETY: ['brand.violet', 'brand.violet-bg'],
  COMFORT: ['brand.green', 'brand.green-bg'],
  REST: ['brand.coral-deep', 'brand.coral-bg'],
  CUSTOM: ['brand.teal', 'brand.teal-bg'],
} as const satisfies Record<RouteProfileChoice, readonly [string, string]>;

const PROFILE_FACTORS = {
  MOBILITY: ['AVOID_STAIRS', 'AVOID_STEEP_SLOPE', 'AVOID_KERB', 'AVOID_NARROW', 'PREFER_GENTLE'],
  SAFETY: ['PREFER_TACTILE', 'PREFER_FEW_CROSSINGS', 'AVOID_NARROW'],
  COMFORT: ['PREFER_GREEN', 'PREFER_SHADE'],
  REST: ['PREFER_REST', 'PREFER_SHADE', 'PREFER_GENTLE'],
} as const satisfies Record<
  Exclude<RouteProfileChoice, 'DEFAULT' | 'CUSTOM'>,
  readonly ConditionKey[]
>;

const PROFILE_ROWS = [
  ['MOBILITY', 'SAFETY'],
  ['COMFORT', 'REST'],
] as const;

export const profileName = (profile: RouteProfileChoice): string => t(`route.profile.${profile}`);

export function withRo(name: string): string {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  if (!(code >= 0 && code <= 11171)) return `${name}(으)로`;
  const final = code % 28;
  return `${name}${final === 0 || final === 8 ? '로' : '으로'}`;
}

export function useProfileOneColumn(): boolean {
  const scale = useLayoutScale();
  const large = useIsLargeLayout();
  const { width } = useWindowDimensions();
  return large || scale >= 1.2 || width < 350;
}

interface Factor {
  key: string;
  label: string;
  symbol: SymbolSpec;
  kind: 'basis' | 'required' | 'preferred';
}

function profileFactors(profile: RouteProfileChoice, custom: CustomConditions | null): Factor[] {
  if (profile === 'DEFAULT') {
    return [
      {
        key: 'shortest',
        label: t('profile.item.shortest'),
        symbol: SHORTEST_SYMBOL,
        kind: 'basis',
      },
      { key: 'fastest', label: t('profile.item.fastest'), symbol: FASTEST_SYMBOL, kind: 'basis' },
    ];
  }
  const keys =
    profile === 'CUSTOM'
      ? [...(custom?.constraints ?? []), ...(custom?.preferences ?? [])]
      : PROFILE_FACTORS[profile];
  return keys.map((key) => {
    const required = key.startsWith('AVOID_');
    return {
      key,
      label: required ? t(`cond.${key as ConstraintKey}`) : t(`pref.short.${key as PreferenceKey}`),
      symbol: CONDITION_SYMBOL[key],
      kind: required ? 'required' : 'preferred',
    };
  });
}

function spokenFactors(factors: Factor[]): string[] {
  const labels = (kind: Factor['kind']) =>
    factors.filter((factor) => factor.kind === kind).map((factor) => factor.label);
  const required = labels('required');
  const preferred = labels('preferred');
  return [
    ...labels('basis'),
    ...(required.length ? [`${tSpeech('onb.cond.required')} ${required.join(', ')}`] : []),
    ...(preferred.length ? [`${tSpeech('onb.cond.preferred')} ${preferred.join(', ')}`] : []),
  ];
}

function FactorList(props: {
  factors: Factor[];
  wrap?: boolean;
  symbolSize: number;
  compact?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: props.wrap ? 'row' : 'column',
        flexWrap: props.wrap ? 'wrap' : 'nowrap',
        columnGap: space['2'],
        rowGap: props.wrap ? space['1'] : 2,
      }}
    >
      {props.factors.map((factor) => (
        <View
          key={factor.key}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space['1'], maxWidth: '100%' }}
        >
          <SymbolIcon symbol={factor.symbol} size={props.symbolSize} />
          <AppText
            variant={props.compact ? 'caption' : 'label'}
            weight={600}
            style={{ flexShrink: 1 }}
          >
            {factor.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function ProfileChoice(props: {
  profile: RouteProfileChoice;
  checked: boolean;
  factors: Factor[];
  position: string;
  wide: boolean;
  showBadge: boolean;
  showDescription: boolean;
  compact: boolean;
  symbolSize: number;
  onPress: () => void;
}) {
  const colorAt = useColorAt();
  const { profile, checked } = props;
  const title = profileName(profile);
  const description = t(`profile.${profile}.for`);
  const mark = (
    <Icon
      name={checked ? 'check-circle' : 'circle-outline'}
      size={23}
      tone={checked ? 'brand.teal' : 'ink.500'}
    />
  );
  const name = (
    <AppText variant="headline" weight={700} style={{ flexShrink: 1 }}>
      {title}
    </AppText>
  );
  const details = props.showDescription ? (
    <AppText variant="label" tone="ink.600">
      {description}
    </AppText>
  ) : null;
  const factors = (
    <FactorList
      factors={props.factors}
      wrap={props.wide}
      symbolSize={props.symbolSize}
      compact={props.compact}
    />
  );
  let content: ReactNode;
  if (props.wide) {
    content = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['3'] }}>
        <ProfileIcon profile={profile} size={40} />
        <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
          {name}
          {details}
          {factors}
        </View>
        {mark}
      </View>
    );
  } else {
    content = (
      <>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: space['1'],
          }}
        >
          {props.showBadge ? <ProfileIcon profile={profile} size={36} /> : name}
          {mark}
        </View>
        {props.showBadge ? name : null}
        {details}
        <View style={{ height: 1, backgroundColor: colorAt('line.card') }} />
        {factors}
      </>
    );
  }
  return (
    <Pressable
      testID={`route-profile-${profile}`}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={[
        title,
        tSpeech(`profile.${profile}.for`),
        ...spokenFactors(props.factors),
        props.position,
      ].join(', ')}
      {...choiceTabIndex(checked)}
      onPress={props.onPress}
      onFocus={(event) => {
        const element = event.currentTarget as unknown as HTMLElement | null;
        element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }}
      style={({ pressed }) => ({
        ...(props.wide ? {} : { flex: 1, minWidth: 0 }),
        minHeight: size['touch-min-android-dp'],
        padding: space['3'] + (checked ? 0 : 1),
        gap: props.compact ? space['1'] : space['2'],
        borderWidth: checked ? 2 : 1,
        borderColor: colorAt(checked ? 'brand.teal' : 'line.default'),
        borderRadius: radius.card,
        backgroundColor: colorAt(
          checked ? 'brand.teal-bg' : pressed ? 'surface.sunken' : 'surface.card',
        ),
      })}
    >
      {content}
    </Pressable>
  );
}

export function RouteProfileChoices(props: {
  value: RouteProfileChoice;
  custom?: CustomConditions | null;
  twoColumns?: boolean;
  fill?: boolean;
  onChange: (profile: RouteProfileChoice) => void;
}) {
  const oneColumn = useProfileOneColumn() || props.twoColumns === false;
  const { height } = useWindowDimensions();
  const scale = useLayoutScale();
  const custom = props.custom ?? null;
  const options: RouteProfileChoice[] = [
    ...WALK_ROUTE_PROFILES,
    ...(custom || props.value === 'CUSTOM' ? ['CUSTOM' as const] : []),
  ];
  const showBadge = height >= (custom ? 900 : 800);
  const showDescription = height >= (custom ? 980 : 920);
  const compact = height < (custom ? 850 : 690);
  const rowMinHeight = Math.ceil(
    (showDescription ? 264 : showBadge ? 216 : compact ? 156 : 176) * scale,
  );
  const card = (profile: RouteProfileChoice, wide: boolean) => (
    <ProfileChoice
      key={profile}
      profile={profile}
      checked={profile === props.value}
      factors={profileFactors(profile, custom)}
      position={tSpeech('route.position', { n: options.length, i: options.indexOf(profile) + 1 })}
      wide={wide}
      showBadge={showBadge}
      showDescription={profile !== 'DEFAULT' && (oneColumn || (!wide && showDescription))}
      compact={!wide && compact}
      symbolSize={Math.round((!wide && compact ? 16 : 18) * Math.min(1.5, scale))}
      onPress={() => props.onChange(profile)}
    />
  );
  return (
    <View
      testID="route-profile-options"
      accessibilityRole="radiogroup"
      accessibilityLabel={t('profile.group')}
      {...radioGroupKeys}
      style={{ flexGrow: props.fill && !oneColumn ? 1 : 0, gap: space['3'] }}
    >
      {oneColumn ? (
        options.map((profile) => card(profile, true))
      ) : (
        <>
          {card('DEFAULT', true)}
          {PROFILE_ROWS.map((row) => (
            <View
              key={row[0]}
              style={{
                flexGrow: props.fill ? 1 : 0,
                flexBasis: props.fill ? 0 : 'auto',
                minHeight: props.fill ? rowMinHeight : undefined,
                flexDirection: 'row',
                gap: space['3'],
              }}
            >
              {row.map((profile) => card(profile, false))}
            </View>
          ))}
          {options.includes('CUSTOM') ? card('CUSTOM', true) : null}
        </>
      )}
    </View>
  );
}

export function ProfileIcon({
  profile,
  size = 34,
}: {
  profile: RouteProfileChoice;
  size?: number;
}) {
  const colorAt = useColorAt();
  const [tone, surface] = PROFILE_TONES[profile];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius.pill,
        backgroundColor: colorAt(surface),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={PROFILE_ICONS[profile]} size={Math.round(size * 0.56)} tone={tone} />
    </View>
  );
}
