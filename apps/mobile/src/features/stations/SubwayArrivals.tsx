import type { SubwayArrivalGroup } from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { memo, useMemo } from 'react';
import { View } from 'react-native';
import { arrivalEta } from '../bus/arrival-estimate.ts';
import { useArrivalClock } from '../bus/useArrivalClock.ts';
import type { useSubwayArrivals } from './useSubwayArrivals.ts';

function arrivalLocation(detail: string | null): string | null {
  if (!detail) return null;
  const [, count, station] = /^\[([1-9]\d*)\]\s*번째\s*전역\s*\(([^()]+)\)$/.exec(detail) ?? [];
  if (count && station?.trim()) {
    return t('station.arrivals_stops_away', { count, station: station.trim() });
  }
  const previousStatus = /^전역\s*(진입|도착|출발)$/.exec(detail)?.[1];
  return previousStatus
    ? t('station.arrivals_previous_station', { status: previousStatus })
    : detail;
}

export function SubwayArrivals({
  arrivals,
  active,
  onRetry,
}: {
  arrivals: ReturnType<typeof useSubwayArrivals>['arrivals'];
  active: boolean;
  onRetry: () => void;
}) {
  const sourceGroups = arrivals?.groups;
  const { groups, endsAt } = useMemo(() => {
    let endsAt = 0;
    const groups = sourceGroups?.map((group) => ({
      ...group,
      trains: group.trains.slice(0, 2).map((train) => {
        const at = train.arrives_at ? Date.parse(train.arrives_at) : NaN;
        const arrivalTime = Number.isFinite(at) ? at : null;
        if (arrivalTime !== null) endsAt = Math.max(endsAt, arrivalTime);
        return { train, arrivalTime };
      }),
    }));
    return { groups, endsAt };
  }, [sourceGroups]);
  const now = useArrivalClock(active && endsAt > 0, 0, endsAt);

  const statusCopy = {
    live: 'station.arrivals_empty',
    none: 'station.arrivals_empty',
    unavailable: 'station.arrivals_unavailable',
    unconfigured: 'station.arrivals_unconfigured',
    error: 'station.arrivals_error',
  } as const;
  const status = t(arrivals ? statusCopy[arrivals.status] : 'station.arrivals_loading');

  return (
    <View testID="subway-home-arrivals" style={{ gap: space['2'] }}>
      <AppText accessibilityRole="header" variant="label" weight={700}>
        {t('station.arrivals')}
      </AppText>
      {groups?.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
          {groups.map(({ line, direction, toward, trains }) => (
            <View
              key={`${line}:${direction}`}
              testID={`subway-arrival-${line}-${direction}`}
              style={{
                flexBasis: 140,
                flexGrow: 1,
                minWidth: 0,
                gap: space['1'],
                padding: space['2'],
                borderRadius: radius.card,
                borderWidth: 1,
                borderColor: colorAt('line.card'),
                backgroundColor: colorAt('surface.card'),
              }}
            >
              <AppText
                accessibilityRole="header"
                variant="label"
                weight={700}
                tone="brand.route-ink"
              >
                {t('station.arrivals_direction', { line, direction })}
              </AppText>
              {toward ? (
                <AppText variant="caption" tone="ink.600">
                  {t('station.arrivals_toward', { name: toward })}
                </AppText>
              ) : null}
              {trains.length ? (
                trains.map(({ train, arrivalTime }, index) => (
                  <SubwayTrainRow
                    key={train.id}
                    train={train}
                    seconds={
                      arrivalTime === null
                        ? null
                        : Math.max(0, Math.ceil((arrivalTime - now) / 1000))
                    }
                    divided={index > 0}
                  />
                ))
              ) : (
                <AppText variant="caption" tone="ink.600">
                  {t('station.arrivals_empty')}
                </AppText>
              )}
            </View>
          ))}
        </View>
      ) : (
        <>
          <AppText variant="caption" tone="ink.600" accessibilityLiveRegion="polite">
            {status}
          </AppText>
          {arrivals?.status === 'error' && active ? (
            <Button
              testID="subway-arrivals-retry"
              variant="secondary"
              label={t('bus.retry')}
              onPress={onRetry}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

const SubwayTrainRow = memo(function SubwayTrainRow({
  train,
  seconds,
  divided,
}: {
  train: SubwayArrivalGroup['trains'][number];
  seconds: number | null;
  divided: boolean;
}) {
  const eta = seconds === null ? undefined : arrivalEta(seconds, 'seconds', 0);
  const progress = eta?.screen ?? arrivalLocation(train.detail);
  const destination = [
    t('station.arrivals_destination', { name: train.destination }),
    train.express ? t('station.arrivals_express') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'baseline',
          columnGap: space['2'],
        },
        divided && {
          paddingTop: space['1'],
          borderTopWidth: 1,
          borderTopColor: colorAt('line.card'),
        },
      ]}
    >
      <AppText variant="label" weight={600} style={{ flexShrink: 1 }}>
        {destination}
      </AppText>
      {progress ? (
        <AppText
          variant="label"
          tone={eta ? 'brand.route-ink' : 'ink.600'}
          weight={eta ? 700 : undefined}
          accessibilityLabel={eta?.speech ?? undefined}
          style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}
        >
          {progress}
        </AppText>
      ) : null}
    </View>
  );
});
