import type { TransitJourney, TransitJourneyLeg } from '@modu/contracts';
import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '../../ui/Icon.tsx';

const journeyMode = {
  BUS: 'transit.compare.bus',
  SUBWAY: 'transit.compare.subway',
  BUS_AND_SUBWAY: 'transit.compare.mixed',
} as const;

const legInfo = {
  BUS: { icon: 'bus', label: 'transit.compare.bus' },
  SUBWAY: { icon: 'subway-variant', label: 'transit.compare.subway' },
  WALKING: { icon: 'walk', label: 'trip.mode.walk' },
} as const satisfies Record<TransitJourneyLeg['mode'], { icon: IconName; label: string }>;

export function TransitJourneyCard({ journey }: { journey: TransitJourney }) {
  const [expanded, setExpanded] = useState(false);
  const summary = { walk: journey.walking_min, transfers: journey.transfers };
  const duration = t('itin.total', { min: journey.total_min });
  const mode = t(journeyMode[journey.mode]);
  const lines = journey.legs.flatMap((leg) =>
    leg.mode === 'WALKING' || !leg.label ? [] : [leg.label],
  );
  const testID = `transit-journey-${journey.id}`;

  return (
    <View
      style={{
        borderRadius: radius.card,
        borderColor: colorAt('line.card'),
        borderWidth: 1,
        backgroundColor: colorAt('surface.card'),
        overflow: 'hidden',
      }}
    >
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        accessibilityLabel={[
          mode,
          duration,
          tSpeech('transit.compare.summary', summary),
          ...lines,
        ].join(', ')}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => ({
          padding: space['4'],
          gap: space['2'],
          backgroundColor: colorAt(pressed ? 'surface.selected' : 'surface.card'),
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
          <View style={{ flex: 1, gap: space['1'] }}>
            <AppText variant="label" weight={700} tone="brand.route-ink">
              {mode}
            </AppText>
            <AppText variant="figure">{duration}</AppText>
          </View>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} tone="ink.600" />
        </View>
        <AppText tone="ink.600">{t('transit.compare.summary', summary)}</AppText>
        {lines.length > 0 ? <AppText weight={600}>{lines.join(' → ')}</AppText> : null}
      </Pressable>
      {expanded ? (
        <View
          testID={`${testID}-details`}
          style={{
            borderTopWidth: 1,
            borderTopColor: colorAt('line.divider'),
            padding: space['4'],
            gap: space['3'],
          }}
        >
          {journey.legs.map((leg, index) => {
            const info = legInfo[leg.mode];
            const from = leg.from;
            const to = leg.to;
            const transfer = leg.mode === 'WALKING' && from !== null && from === to;
            const points = transfer
              ? null
              : from && to
                ? t('transit.compare.leg_points', { from, to })
                : (from ?? to);
            return (
              <View key={index} style={{ flexDirection: 'row', gap: space['2'] }}>
                <Icon
                  name={transfer ? 'transit-transfer' : info.icon}
                  size={20}
                  tone="brand.route"
                />
                <View style={{ flex: 1, gap: space['1'] }}>
                  <AppText weight={700}>
                    {transfer
                      ? t('transit.compare.subway_transfer', { station: from })
                      : (leg.label ?? t(info.label))}
                  </AppText>
                  {points ? (
                    <AppText
                      tone="ink.600"
                      accessibilityLabel={
                        from && to ? tSpeech('transit.compare.leg_points', { from, to }) : points
                      }
                    >
                      {points}
                    </AppText>
                  ) : null}
                </View>
                <AppText variant="label" tone="ink.600">
                  {t('transit.compare.duration', { min: leg.duration_min })}
                </AppText>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
