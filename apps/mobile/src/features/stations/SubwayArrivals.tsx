import type { SubwayArrivalGroup } from '@modu/contracts';
import { t } from '@modu/copy';
import { radius, size, space } from '@modu/ui';
import { AppText, Button, useColorAt } from '@modu/ui/native';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { choiceTabIndex, radioGroupKeys } from '../../ui/web-choice-keys.ts';
import { arrivalEta } from '../bus/arrival-estimate.ts';
import { useArrivalClock } from '../bus/useArrivalClock.ts';
import { canonicalSubwayLine, subwayLinePalette } from './SubwayLineLabels.tsx';
import type { useSubwayArrivals } from './useSubwayArrivals.ts';

const DIRECTION_ICONS = {
  상행: 'chevron-up',
  하행: 'chevron-down',
  내선: 'swap-horizontal',
  외선: 'swap-horizontal',
} satisfies Record<SubwayArrivalGroup['direction'], IconName>;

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
  stationLines,
  active,
  onRetry,
}: {
  arrivals: ReturnType<typeof useSubwayArrivals>['arrivals'];
  stationLines: readonly string[];
  active: boolean;
  onRetry: () => void;
}) {
  const colorAt = useColorAt();
  const [selectedLine, setSelectedLine] = useState<string | null>(null);
  const sourceGroups = arrivals?.groups;
  const { lines, endsAt } = useMemo(() => {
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
    const lines = new Map<string, NonNullable<typeof groups>>();
    for (const group of groups ?? []) {
      const directions = lines.get(group.line);
      if (directions) directions.push(group);
      else lines.set(group.line, [group]);
    }
    return { lines, endsAt };
  }, [sourceGroups]);
  const availableLines = useMemo(
    () => [...new Set([...stationLines, ...lines.keys()].map(canonicalSubwayLine))],
    [stationLines, lines],
  );
  const lineFilter = availableLines.includes(selectedLine ?? '') ? selectedLine : null;
  const visibleLines = [...lines].filter(
    ([line]) => lineFilter === null || canonicalSubwayLine(line) === lineFilter,
  );
  const now = useArrivalClock(active && endsAt > 0, 0, endsAt);

  const statusCopy = {
    live: 'station.arrivals_empty',
    none: 'station.arrivals_empty',
    unavailable: 'station.arrivals_unavailable',
    unconfigured: 'station.arrivals_unconfigured',
    error: 'station.arrivals_error',
  } as const;
  const status =
    lineFilter && arrivals?.status === 'live'
      ? t('station.arrivals_line_empty', { line: lineFilter })
      : t(arrivals ? statusCopy[arrivals.status] : 'station.arrivals_loading');
  const error = arrivals?.status === 'error';

  return (
    <View testID="subway-home-arrivals" style={styles.list}>
      <View style={styles.iconRow}>
        <Icon name="timer-outline" size={20} tone="brand.route-ink" />
        <AppText accessibilityRole="header" variant="headline" style={styles.wrapText}>
          {t('station.arrivals')}
        </AppText>
      </View>
      {availableLines.length > 1 ? (
        <SubwayLineFilter
          lines={availableLines}
          selectedLine={lineFilter}
          onChange={setSelectedLine}
        />
      ) : null}
      {visibleLines.length ? (
        visibleLines.map(([line, groups]) => (
          <View
            key={line}
            style={[
              styles.lineCard,
              { borderColor: colorAt('line.card'), backgroundColor: colorAt('surface.card') },
            ]}
          >
            <SubwayLineHeading line={line} />
            {groups.map(({ direction, toward, trains }, index) => (
              <View
                key={direction}
                testID={`subway-arrival-${line}-${direction}`}
                style={[
                  styles.directionGroup,
                  index > 0 && { borderTopWidth: 1, borderTopColor: colorAt('line.card') },
                ]}
              >
                <View style={styles.directionHeader}>
                  <View style={styles.iconRow}>
                    <Icon name={DIRECTION_ICONS[direction]} size={18} tone="brand.route-ink" />
                    <AppText
                      accessibilityRole="header"
                      accessibilityLabel={t('station.arrivals_direction', { line, direction })}
                      variant="label"
                      weight={700}
                    >
                      {direction}
                    </AppText>
                  </View>
                  {toward ? (
                    <AppText variant="label" tone="ink.600" style={styles.wrapText}>
                      {t('station.arrivals_toward', { name: toward })}
                    </AppText>
                  ) : null}
                </View>
                {trains.length ? (
                  trains.map(({ train, arrivalTime }, trainIndex) => (
                    <SubwayTrainRow
                      key={train.id}
                      train={train}
                      seconds={
                        arrivalTime === null
                          ? null
                          : Math.max(0, Math.ceil((arrivalTime - now) / 1000))
                      }
                      divided={trainIndex > 0}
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
        ))
      ) : (
        <>
          <View
            style={[styles.iconRow, styles.notice, { backgroundColor: colorAt('surface.sunken') }]}
          >
            <Icon
              name={error ? 'alert-outline' : arrivals ? 'information-outline' : 'clock-outline'}
              size={18}
              tone={error ? 'status.danger' : 'ink.600'}
            />
            <AppText
              variant="label"
              tone="ink.600"
              accessibilityLiveRegion="polite"
              style={styles.wrapText}
            >
              {status}
            </AppText>
          </View>
          {error && active ? (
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

function SubwayLineFilter({
  lines,
  selectedLine,
  onChange,
}: {
  lines: readonly string[];
  selectedLine: string | null;
  onChange: (line: string | null) => void;
}) {
  const colorAt = useColorAt();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t('station.arrivals_filter')}
      {...radioGroupKeys}
      style={styles.filterRow}
    >
      {[null, ...lines].map((line) => {
        const selected = line === selectedLine;
        const colors = line ? subwayLinePalette(line) : undefined;
        const ink = colors?.ink ?? colorAt('brand.route-ink');
        return (
          <Pressable
            key={line ?? 'all'}
            testID={`subway-arrivals-filter-${line ?? 'all'}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            aria-checked={selected}
            {...choiceTabIndex(selected)}
            onPress={() => onChange(line)}
            style={({ pressed }) => [
              styles.filterChoice,
              {
                borderColor: selected ? ink : colorAt('line.control'),
                backgroundColor: selected
                  ? (colors?.background ?? colorAt('surface.selected'))
                  : colorAt(pressed ? 'surface.sunken' : 'surface.card'),
              },
            ]}
          >
            {colors ? (
              <View aria-hidden style={[styles.filterDot, { backgroundColor: ink }]} />
            ) : null}
            <AppText
              variant="label"
              weight={selected ? 700 : 500}
              style={[styles.wrapText, selected && { color: ink }]}
            >
              {line ?? t('station.arrivals_all')}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function SubwayLineHeading({ line }: { line: string }) {
  const colorAt = useColorAt();
  const colors = subwayLinePalette(line);
  const ink = colors?.ink ?? colorAt('ink.600');
  return (
    <View
      testID={`subway-line-heading-${line}`}
      style={[
        styles.iconRow,
        styles.lineHeader,
        { backgroundColor: colors?.background ?? colorAt('surface.chip') },
      ]}
    >
      <View
        aria-hidden
        testID={`subway-line-accent-${line}`}
        style={[styles.lineAccent, { backgroundColor: ink }]}
      />
      <Icon name="subway-variant" size={20} tone="ink.600" />
      <AppText
        accessibilityRole="header"
        variant="headline"
        style={[styles.wrapText, { color: ink }]}
      >
        {line}
      </AppText>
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
  const colorAt = useColorAt();
  const eta = seconds === null ? undefined : arrivalEta(seconds, 'seconds', 0);
  const progress = eta?.screen ?? arrivalLocation(train.detail);
  const tone = eta ? 'brand.route-ink' : 'ink.600';
  return (
    <View
      style={[
        styles.trainRow,
        divided && { borderTopWidth: 1, borderTopColor: colorAt('line.divider') },
      ]}
    >
      <View style={styles.destination}>
        <Icon name="map-marker-outline" size={16} tone="ink.600" />
        <AppText variant="label" weight={700} style={styles.wrapText}>
          {t('station.arrivals_destination', { name: train.destination })}
        </AppText>
        {train.express ? (
          <AppText
            variant="caption"
            weight={700}
            tone="brand.route-ink"
            style={[styles.express, { backgroundColor: colorAt('surface.selected') }]}
          >
            {t('station.arrivals_express')}
          </AppText>
        ) : null}
      </View>
      {progress ? (
        <View
          style={[
            styles.status,
            { backgroundColor: colorAt(eta ? 'surface.selected' : 'surface.chip') },
          ]}
        >
          <Icon name={eta ? 'clock-outline' : 'map-marker-path'} size={16} tone={tone} />
          <AppText
            variant="label"
            tone={tone}
            weight={eta ? 700 : undefined}
            accessibilityLabel={eta?.speech}
            style={[styles.wrapText, styles.numeric]}
          >
            {progress}
          </AppText>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  list: { gap: space['3'] },
  iconRow: { flexDirection: 'row', alignItems: 'center', gap: space['2'], minWidth: 0 },
  wrapText: { flexShrink: 1, minWidth: 0 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] },
  filterChoice: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: space['2'],
    maxWidth: '100%',
    minHeight: size['touch-min-android-dp'],
    paddingHorizontal: space['3'],
    paddingVertical: space['1'],
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  filterDot: { width: space['2'], height: space['2'], borderRadius: radius.pill, flexShrink: 0 },
  lineCard: { borderRadius: radius.card, borderWidth: 1, overflow: 'hidden' },
  lineHeader: {
    paddingHorizontal: space['3'],
    paddingVertical: space['2'],
  },
  lineAccent: { width: space['1'], height: space['5'], borderRadius: radius.pill, flexShrink: 0 },
  directionGroup: { paddingHorizontal: space['3'], paddingVertical: space['2'] },
  directionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space['2'],
    rowGap: space['1'],
    marginBottom: space['1'],
  },
  trainRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space['2'],
    rowGap: space['1'],
    paddingVertical: space['2'],
  },
  destination: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    flexGrow: 1,
    maxWidth: '100%',
    minWidth: 0,
    gap: space['1'],
  },
  express: {
    paddingHorizontal: space['2'],
    paddingVertical: space['1'],
    borderRadius: radius.pill,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['1'],
    maxWidth: '100%',
    minWidth: 0,
    borderRadius: radius.inner,
    paddingHorizontal: space['2'],
    paddingVertical: space['1'],
  },
  numeric: { fontVariant: ['tabular-nums'] },
  notice: {
    paddingHorizontal: space['3'],
    paddingVertical: space['2'],
    borderRadius: radius.inner,
  },
});
