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

function stopPhrase(kind: 'board' | 'alight', stop: string | null | undefined) {
  if (!stop) return null;
  const key = kind === 'board' ? 'transit.compare.board' : 'transit.compare.alight';
  return { screen: t(key, { stop }), speech: tSpeech(key, { stop }) };
}

export function TransitJourneyCard({
  journey,
  originName,
  destinationName,
}: {
  journey: TransitJourney;
  originName?: string;
  destinationName?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const summary = { walk: journey.walking_min, transfers: journey.transfers };
  const duration = t('itin.total', { min: journey.total_min });
  const mode = t(journeyMode[journey.mode]);
  const rides = journey.legs.flatMap((leg, index) =>
    leg.mode === 'WALKING' ? [] : [{ leg, index }],
  );
  const firstRide = rides[0];
  const lastRide = rides.at(-1);
  const lines = rides.flatMap(({ leg }) => (leg.label ? [leg.label] : []));
  const stops = [
    stopPhrase('board', firstRide?.leg.from),
    stopPhrase('alight', lastRide?.leg.to),
  ].filter((stop) => stop !== null);
  const finalWalkMin = lastRide
    ? journey.legs.slice(lastRide.index + 1).reduce((total, leg) => total + leg.duration_min, 0)
    : 0;
  const finalWalk = finalWalkMin > 0 ? { min: finalWalkMin } : null;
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
          ...stops.map((stop) => stop.speech),
          finalWalk ? tSpeech('transit.compare.walk_to_destination', finalWalk) : null,
        ]
          .filter(Boolean)
          .join(', ')}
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
        {stops.length > 0 ? (
          <AppText tone="ink.600">{stops.map((stop) => stop.screen).join(' · ')}</AppText>
        ) : null}
        {finalWalk ? (
          <AppText weight={600} testID={`${testID}-final-walk`}>
            {t('transit.compare.walk_to_destination', finalWalk)}
          </AppText>
        ) : null}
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
            const walking = leg.mode === 'WALKING';
            const from =
              leg.from ??
              (walking ? (index === 0 ? originName : journey.legs[index - 1]?.to) : null);
            const to =
              leg.to ??
              (walking
                ? index === journey.legs.length - 1
                  ? (destinationName ?? t('itin.destination'))
                  : journey.legs[index + 1]?.from
                : null);
            const transfer =
              walking && index > 0 && index < journey.legs.length - 1 && !!from && from === to;
            const points =
              !walking || transfer
                ? null
                : from && to
                  ? t('transit.compare.leg_points', { from, to })
                  : (from ?? to);
            const board = walking ? null : stopPhrase('board', from);
            const alight = walking ? null : stopPhrase('alight', to);
            return (
              <View key={index} style={{ flexDirection: 'row', gap: space['2'] }}>
                <Icon
                  name={transfer ? 'transit-transfer' : info.icon}
                  size={20}
                  tone="brand.route"
                />
                <View style={{ flex: 1, minWidth: 0, gap: space['1'] }}>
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
                  {walking ? null : (
                    <>
                      <AppText tone="ink.600" accessibilityLabel={board?.speech}>
                        {board?.screen ?? t('transit.compare.board_unknown')}
                      </AppText>
                      <AppText tone="ink.600" accessibilityLabel={alight?.speech}>
                        {alight?.screen ?? t('transit.compare.alight_unknown')}
                      </AppText>
                    </>
                  )}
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
