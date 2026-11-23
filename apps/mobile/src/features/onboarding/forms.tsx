import { useState } from 'react';
import {
  DEFAULT_CLIENT_POLICY,
  type ConstraintKey,
  type FacilityInterest,
  type PreferenceKey,
  type RouteLevel,
  type TextScale,
} from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText, Button, ButtonRow } from '@modu/ui/native';
import { Pressable, Text, View } from 'react-native';
import { guidanceOutput } from '../../guidance-output/index.ts';
import { announce } from '../../platform/a11y.ts';
import { useEnvRanking } from '../settings/server-policy.ts';
import {
  ALL_CONSTRAINTS,
  ALL_FACILITY_INTERESTS,
  ALL_PREFERENCES,
  inOrder,
  PREFERENCE_MAX,
  WHEELCHAIR_WIDTH_CM,
  type DeviceSettings,
} from '../settings/schema.ts';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { SectionCard, ToggleRow } from '../../ui/ListRow.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { TileGrid, ToggleTile } from '../../ui/Tile.tsx';
import { radioGroupKeys } from '../../ui/web-choice-keys.ts';
import { INTEREST_ICON, INTEREST_ICON_TONE } from '../map/interest-icons.ts';
import { levelName } from '../routes/level.ts';
import { RouteLevelForm } from '../settings/RouteLevelForm.tsx';
import { InfoBox } from './Scaffold.tsx';

const TEXT_SCALES: TextScale[] = ['DEFAULT', 'LARGE', 'XLARGE'];
const scaleLabel = (s: TextScale) => t(`settings.text_scale.${s}` as CopyKey);

const SCALE_GLYPH: Record<TextScale, number> = { DEFAULT: 18, LARGE: 24, XLARGE: 30 };

export interface AccessibilityFormProps {
  value: DeviceSettings['accessibility'];
  onChange: (next: DeviceSettings['accessibility']) => void;
  screenReaderOn: boolean;
  autoVoiced: boolean;
  scaleAnnounceKey: 'onb.a11y.text_scale_changed' | 'settings.text_scale.saved';
}

export function AccessibilityForm({
  value,
  onChange,
  screenReaderOn,
  autoVoiced,
  scaleAnnounceKey,
  compact,
}: AccessibilityFormProps & { compact?: boolean }) {
  if (compact)
    return (
      <AccessibilityCompact
        value={value}
        onChange={onChange}
        scaleAnnounceKey={scaleAnnounceKey}
        screenReaderOn={screenReaderOn}
        autoVoiced={autoVoiced}
      />
    );
  return (
    <View style={{ gap: space['5'] }}>
      {screenReaderOn ? (
        <InfoBox
          testID="sr-banner"
          text={t(autoVoiced ? 'onb.a11y.sr_detected' : 'onb.a11y.sr_on_now')}
        />
      ) : null}
      <TileGrid>
        <ToggleTile
          role="switch"
          testID="toggle-voice"
          icon="volume-high"
          label={t('onb.a11y.voice_short')}
          speech={t('onb.a11y.voice')}
          checked={value.voice}
          onChange={(voice) => onChange({ ...value, voice })}
        />
        <ToggleTile
          role="switch"
          testID="toggle-haptic"
          icon="vibrate"
          label={t('onb.a11y.haptic_short')}
          speech={t('onb.a11y.haptic')}
          checked={value.haptic}
          onChange={(haptic) => onChange({ ...value, haptic })}
        />
      </TileGrid>

      <View
        testID="text-scale"
        accessibilityRole="radiogroup"
        accessibilityLabel={t('settings.text_scale.title')}
        {...radioGroupKeys}
        style={{ gap: space['2'] }}
      >
        <AppText variant="headline" accessibilityRole="header">
          {t('settings.text_scale.title')}
        </AppText>
        <TileGrid>
          {TEXT_SCALES.map((s, i) => (
            <ToggleTile
              key={s}
              role="radio"
              columns={3}
              icon="format-size"
              glyph={
                <Text
                  accessible={false}
                  importantForAccessibility="no"
                  allowFontScaling={false}
                  style={{
                    fontSize: SCALE_GLYPH[s],
                    lineHeight: 40,
                    fontWeight: '700',
                    color: colorAt('ink.900'),
                  }}
                >
                  {t('onb.a11y.scale_glyph')}
                </Text>
              }
              label={scaleLabel(s)}
              speech={`${scaleLabel(s)}, ${TEXT_SCALES.length}개 중 ${i + 1}번째`}
              checked={value.text_scale === s}
              onChange={() => {
                onChange({ ...value, text_scale: s });
                announce(t(scaleAnnounceKey, { scale: scaleLabel(s) }));
              }}
            />
          ))}
        </TileGrid>
      </View>
      <View
        style={{
          backgroundColor: colorAt('surface.card'),
          borderRadius: radius.inner,
          borderWidth: 1,
          borderColor: colorAt('line.card'),
          padding: space['4'],
          gap: space['1'],
        }}
      >
        <AppText
          testID="scale-preview"
          variant="body"
          weight={600}
          accessibilityLabel={`${t('onb.a11y.preview_label')}, ${tSpeech('nav.crossing_ahead', { m: 120 })}`}
        >
          {t('nav.crossing_ahead', { m: 120 })}
        </AppText>
      </View>
      <ButtonRow>
        <Button
          testID="preview-voice"
          variant="secondary"
          label={t('onb.a11y.preview_voice')}
          disabled={!value.voice}
          onPress={() => {
            guidanceOutput.previewVoice({
              screen: t('nav.crossing_ahead', { m: 120 }),
              speech: tSpeech('nav.crossing_ahead', { m: 120 }),
            });
          }}
        />
        <Button
          testID="preview-haptic"
          variant="secondary"
          label={t('onb.a11y.preview_haptic')}
          onPress={() => {
            guidanceOutput.previewHaptics(PREVIEW_HAPTICS);
          }}
        />
      </ButtonRow>
    </View>
  );
}

function AccessibilityCompact(props: {
  value: AccessibilityFormProps['value'];
  onChange: AccessibilityFormProps['onChange'];
  scaleAnnounceKey: AccessibilityFormProps['scaleAnnounceKey'];
  screenReaderOn: boolean;
  autoVoiced: boolean;
}) {
  const { value, onChange } = props;
  return (
    <View style={{ gap: space['3'] }}>
      {props.screenReaderOn ? (
        <InfoBox
          testID="sr-banner"
          text={t(props.autoVoiced ? 'onb.a11y.sr_detected' : 'onb.a11y.sr_on_now')}
        />
      ) : null}
      <SectionCard>
        <ToggleRow
          quiet
          testID="toggle-voice"
          icon="volume-high"
          title={t('onb.a11y.voice_short')}
          detail={t('onb.a11y.voice')}
          value={value.voice}
          onChange={(voice) => onChange({ ...value, voice })}
        />
        <ToggleRow
          quiet
          testID="toggle-haptic"
          icon="vibrate"
          title={t('onb.a11y.haptic_short')}
          detail={t('onb.a11y.haptic')}
          value={value.haptic}
          onChange={(haptic) => onChange({ ...value, haptic })}
        />
      </SectionCard>
      <ButtonRow>
        <Button
          testID="preview-voice"
          variant="secondary"
          label={t('onb.a11y.preview_voice')}
          disabled={!value.voice}
          onPress={() => {
            guidanceOutput.previewVoice({
              screen: t('nav.crossing_ahead', { m: 120 }),
              speech: tSpeech('nav.crossing_ahead', { m: 120 }),
            });
          }}
        />
        <Button
          testID="preview-haptic"
          variant="secondary"
          label={t('onb.a11y.preview_haptic')}
          onPress={() => {
            guidanceOutput.previewHaptics(PREVIEW_HAPTICS);
          }}
        />
      </ButtonRow>
      <View style={{ gap: space['2'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {t('settings.text_scale.title')}
        </AppText>
        <Segmented
          testID="text-scale"
          label={t('settings.text_scale.title')}
          value={value.text_scale}
          options={TEXT_SCALES.map((s, i) => ({
            value: s,
            label: scaleLabel(s),
            speech: `${scaleLabel(s)}, ${TEXT_SCALES.length}개 중 ${i + 1}번째`,
            glyph: (
              <Text
                accessible={false}
                importantForAccessibility="no"
                allowFontScaling={false}
                style={{
                  fontSize: SCALE_GLYPH[s] * 0.75,
                  lineHeight: 30,
                  fontWeight: '700',
                  color: colorAt('ink.900'),
                }}
              >
                {t('onb.a11y.scale_glyph')}
              </Text>
            ),
          }))}
          onChange={(s) => {
            onChange({ ...value, text_scale: s });
            announce(t(props.scaleAnnounceKey, { scale: scaleLabel(s) }));
          }}
        />
      </View>
    </View>
  );
}

export const PREVIEW_HAPTICS = ['HAP-TURN-L', 'HAP-CROSSING'] as const;

export interface ConditionsValue {
  constraints: ConstraintKey[];
  preferences: PreferenceKey[];
  wheelchair_width_cm?: number;
  route_level: RouteLevel;
}

const { thresholds } = DEFAULT_CLIENT_POLICY;
const CONSTRAINT_SUB: Partial<
  Record<ConstraintKey, { key: CopyKey; params: Record<string, number> }>
> = {
  AVOID_STEEP_SLOPE: {
    key: 'cond.AVOID_STEEP_SLOPE.sub',
    params: { pct: thresholds.steep_slope_violation_abs_pct },
  },
  AVOID_KERB: { key: 'cond.AVOID_KERB.sub', params: { cm: thresholds.kerb_violation_cm } },
  AVOID_NARROW: { key: 'cond.AVOID_NARROW.sub', params: { m: thresholds.width_violation_m } },
};
export const CONSTRAINT_ICON: Record<ConstraintKey, IconName> = {
  AVOID_STAIRS: 'stairs',
  AVOID_STEEP_SLOPE: 'slope-uphill',
  AVOID_KERB: 'stairs-up',
  AVOID_NARROW: 'arrow-collapse-horizontal',
};
const PREFERENCE_ICON: Record<PreferenceKey, IconName> = {
  HEAT_REFERENCE: 'thermometer',
  PREFER_GREEN: 'tree-outline',
  PREFER_SHADE: 'umbrella-outline',
  PREFER_REST: 'bench',
  PREFER_REST_SPACING: 'map-marker-distance',
  PREFER_TACTILE: 'braille',
  PREFER_GENTLE: 'slope-downhill',
  PREFER_FEW_CROSSINGS: 'traffic-light',
  PREFER_SMOOTH: 'road-variant',
};

const WIDTH_MARGIN_CM = 30;

function WheelchairWidth({
  value,
  onChange,
}: {
  value: number | undefined;
  onChange: (next: number | undefined) => void;
}) {
  const { min, max, step, initial } = WHEELCHAIR_WIDTH_CM;
  const set = (cm: number | undefined) => {
    onChange(cm);
    announce(
      cm === undefined ? t('wheelchair.width.none') : tSpeech('wheelchair.width.now', { cm }),
    );
  };
  return (
    <View
      testID="wheelchair-width"
      style={{
        gap: space['3'],
        padding: space['4'],
        borderRadius: radius.card,
        borderWidth: 1.5,
        borderColor: colorAt('line.control'),
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['3'] }}>
        <Icon name="arrow-expand-horizontal" size={24} tone="brand.teal" />
        <View style={{ flex: 1 }}>
          <AppText weight={700}>{t('wheelchair.width.title')}</AppText>
          <AppText
            testID="wheelchair-width-value"
            tone="ink.600"
            accessibilityLabel={
              value === undefined
                ? `${t('wheelchair.width.title')}, ${t('wheelchair.width.none')}`
                : `${tSpeech('wheelchair.width.now', { cm: value })}, ${tSpeech('wheelchair.width.hint', { margin: WIDTH_MARGIN_CM })}`
            }
          >
            {value === undefined
              ? t('wheelchair.width.none')
              : `${t('wheelchair.width.value', { cm: value })}, ${t('wheelchair.width.hint', { margin: WIDTH_MARGIN_CM })}`}
          </AppText>
        </View>
      </View>
      {value === undefined ? (
        <Button
          testID="wheelchair-width-add"
          variant="secondary"
          label={t('wheelchair.width.add')}
          onPress={() => set(initial)}
        />
      ) : (
        <ButtonRow>
          <Button
            testID="wheelchair-width-less"
            variant="secondary"
            label={t('wheelchair.width.less')}
            disabled={value <= min}
            onPress={() => set(Math.max(min, value - step))}
          />
          <Button
            testID="wheelchair-width-more"
            variant="secondary"
            label={t('wheelchair.width.more')}
            disabled={value >= max}
            onPress={() => set(Math.min(max, value + step))}
          />
          <Button
            testID="wheelchair-width-clear"
            variant="secondary"
            label={t('wheelchair.width.clear')}
            onPress={() => set(undefined)}
          />
        </ButtonRow>
      )}
    </View>
  );
}

const REFERENCE_ONLY: readonly PreferenceKey[] = ['HEAT_REFERENCE', 'PREFER_GREEN', 'PREFER_SHADE'];

const toggle = <T extends string>(all: readonly T[], list: readonly T[], v: T, on: boolean) =>
  inOrder(all, on ? [...list, v] : list.filter((x) => x !== v));

export function ConditionsForm({
  value,
  onChange,
}: {
  value: ConditionsValue;
  onChange: (next: ConditionsValue) => void;
}) {
  const envRanking = useEnvRanking();
  const allOn = ALL_CONSTRAINTS.every((c) => value.constraints.includes(c));
  const [prefMaxHit, setPrefMaxHit] = useState(false);
  return (
    <View style={{ gap: space['5'] }}>
      <Pressable
        testID="wheelchair-quick"
        accessibilityRole="switch"
        accessibilityState={{ checked: allOn }}
        aria-checked={allOn}
        accessibilityLabel={`${t('onb.cond.wheelchair_quick')}, ${t('onb.cond.wheelchair_quick_sub')}`}
        onPress={() => {
          if (allOn) {
            onChange({
              ...value,
              constraints: value.constraints.filter((c) => !ALL_CONSTRAINTS.includes(c)),
            });
            announce(t('onb.cond.wheelchair_off'));
            return;
          }
          onChange({ ...value, constraints: [...ALL_CONSTRAINTS] });
          announce(t('onb.cond.wheelchair_done'));
        }}
        style={({ pressed }) => ({
          minHeight: size['touch-min-android-dp'] + space['4'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: space['3'],
          paddingHorizontal: space['4'],
          paddingVertical: space['3'],
          borderRadius: radius.card,
          borderWidth: allOn ? 2 : 1.5,
          borderColor: colorAt(allOn ? 'brand.teal' : 'line.control'),
          backgroundColor: colorAt(
            pressed ? 'surface.sunken' : allOn ? 'brand.teal-bg' : 'surface.card',
          ),
        })}
      >
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: radius.pill,
            backgroundColor: colorAt(allOn ? 'brand.teal' : 'brand.route'),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="wheelchair-accessibility" size={28} tone="ink.inverse" />
        </View>
        <View style={{ flex: 1 }}>
          <AppText weight={700}>{t('onb.cond.wheelchair_quick')}</AppText>
        </View>
        <Icon
          name={allOn ? 'check-circle' : 'checkbox-blank-circle-outline'}
          size={28}
          tone={allOn ? 'brand.teal' : 'ink.500'}
        />
      </Pressable>

      <View style={{ gap: space['2'] }}>
        <AppText
          testID="required-header"
          variant="headline"
          accessibilityRole="header"
          accessibilityLabel={[
            t('onb.cond.required'),
            value.constraints.length > 0
              ? tSpeech('onb.cond.tradeoff')
              : value.route_level === 'ADVANCED'
                ? tSpeech('onb.cond.none_note')
                : null,
            tSpeech('onb.cond.always_avoid'),
          ]
            .filter(Boolean)
            .join('. ')}
        >
          {t('onb.cond.required')}
        </AppText>
        <TileGrid>
          {ALL_CONSTRAINTS.map((c) => {
            const sub = CONSTRAINT_SUB[c];
            return (
              <ToggleTile
                key={c}
                role="switch"
                testID={`toggle-${c}`}
                icon={CONSTRAINT_ICON[c]}
                label={t(`cond.short.${c}` as CopyKey)}
                speech={
                  sub
                    ? `${t(`cond.${c}` as CopyKey)}, ${tSpeech(sub.key, sub.params)}`
                    : t(`cond.${c}` as CopyKey)
                }
                checked={value.constraints.includes(c)}
                onChange={(on) =>
                  onChange({
                    ...value,
                    constraints: toggle(ALL_CONSTRAINTS, value.constraints, c, on),
                  })
                }
              />
            );
          })}
        </TileGrid>
        {value.constraints.includes('AVOID_NARROW') ? (
          <WheelchairWidth
            value={value.wheelchair_width_cm}
            onChange={(cm) => {
              const next: ConditionsValue = { ...value };
              if (cm === undefined) delete next.wheelchair_width_cm;
              else next.wheelchair_width_cm = cm;
              onChange(next);
            }}
          />
        ) : null}
      </View>

      <View style={{ gap: space['2'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {t('onb.cond.preferred')}
        </AppText>
        {prefMaxHit ? (
          <AppText testID="pref-max-note" variant="label" weight={700} tone="status.danger">
            {t('pref.max', { n: PREFERENCE_MAX })}
          </AppText>
        ) : null}
        <TileGrid>
          {ALL_PREFERENCES.map((p) => {
            const ref = !envRanking && REFERENCE_ONLY.includes(p);
            return (
              <ToggleTile
                key={p}
                role="switch"
                columns={3}
                testID={`toggle-${p}`}
                icon={PREFERENCE_ICON[p]}
                label={t(`pref.short.${p}` as CopyKey)}
                speech={
                  ref
                    ? `${t(`pref.${p}` as CopyKey)}, ${t('env.reference_only')}`
                    : t(`pref.${p}` as CopyKey)
                }
                checked={value.preferences.includes(p)}
                onChange={(on) => {
                  if (on && value.preferences.length >= PREFERENCE_MAX) {
                    announce(t('pref.max', { n: PREFERENCE_MAX }));
                    setPrefMaxHit(true);
                    return;
                  }
                  if (!on) setPrefMaxHit(false);
                  onChange({
                    ...value,
                    preferences: toggle(ALL_PREFERENCES, value.preferences, p, on),
                  });
                }}
              />
            );
          })}
        </TileGrid>
      </View>

      <RouteLevelForm
        value={value.route_level}
        onChange={(route_level) => onChange({ ...value, route_level })}
      />
    </View>
  );
}

const FACILITY_SUB: Partial<Record<FacilityInterest, CopyKey>> = {
  DISABILITY_FACILITY: 'fac.interest.DISABILITY_FACILITY.sub',
};

export function FacilitiesForm({
  value,
  onChange,
}: {
  value: FacilityInterest[];
  onChange: (next: FacilityInterest[]) => void;
}) {
  const total = ALL_FACILITY_INTERESTS.length;
  return (
    <View style={{ gap: space['4'] }}>
      <TileGrid>
        {ALL_FACILITY_INTERESTS.map((f, index) => {
          const sub = FACILITY_SUB[f];
          const label = t(`fac.interest.${f}` as CopyKey);
          return (
            <ToggleTile
              key={f}
              role="checkbox"
              testID={`check-${f}`}
              icon={INTEREST_ICON[f]}
              iconTone={INTEREST_ICON_TONE[f]}
              label={label}
              speech={`${sub ? `${label}, ${t(sub)}` : label}, ${total}개 중 ${index + 1}번째`}
              checked={value.includes(f)}
              onChange={(on) => onChange(toggle(ALL_FACILITY_INTERESTS, value, f, on))}
            />
          );
        })}
      </TileGrid>
      {value.length === 0 ? (
        <View
          accessible
          accessibilityLabel={tSpeech('onb.fac.none_note')}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
        >
          <Icon name="information-outline" size={20} tone="ink.600" />
          <AppText testID="facilities-none" variant="label" tone="ink.600" style={{ flex: 1 }}>
            {t('onb.fac.none_note')}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

export function conditionsSummary(
  v: Pick<ConditionsValue, 'constraints' | 'preferences'> & { route_level?: RouteLevel },
): string {
  const required = v.constraints.map((c) => t(`cond.${c}` as CopyKey));
  const preferred = v.preferences.map((p) => t(`pref.${p}` as CopyKey));
  return [
    required.length ? required.join(', ') : t('settings.conditions.none'),
    preferred.length ? preferred.join(', ') : t('settings.preferences.none'),
    v.route_level ? t('route.level.summary', { level: levelName(v.route_level) }) : null,
  ]
    .filter(Boolean)
    .join('\n');
}
