import type { EnvMetric } from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { View } from 'react-native';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import type { LegendLine } from './env-layers.ts';

const ICON: Record<EnvMetric, IconName> = { LST: 'thermometer', NDVI: 'leaf' };
const LEVELS = [0, 1, 2, 3, 4] as const;

function ColorBar() {
  return (
    <View
      style={{
        flexDirection: 'row',
        height: 14,
        borderRadius: radius.pill,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colorAt('line.card'),
      }}
    >
      {LEVELS.map((i) => (
        <View key={i} style={{ flex: 1, backgroundColor: colorAt(`env.lst.${i}`) }} />
      ))}
    </View>
  );
}

function DotBar() {
  return (
    <View style={{ flexDirection: 'row', gap: 3 }}>
      {LEVELS.map((i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: 22,
            borderRadius: 6,
            backgroundColor: colorAt(`env.ndvi.${i}`),
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 3,
          }}
        >
          {Array.from({ length: i === 0 ? 0 : Math.min(i, 3) }, (_, k) => (
            <View
              key={k}
              style={{
                width: 3 + i,
                height: 3 + i,
                borderRadius: 4,
                backgroundColor: colorAt(i >= 3 ? 'surface.card' : 'env.ndvi-dot'),
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

export function LegendRow({ line }: { line: LegendLine }) {
  const speech = line.encoding ? `${line.text}, ${line.encoding}` : line.text;
  const shown = line.kind === 'shown';
  return (
    <View
      testID={`env-line-${line.metric}`}
      accessible
      accessibilityLabel={speech}
      style={{ gap: space['2'] }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colorAt(line.metric === 'LST' ? 'brand.coral-bg' : 'brand.teal-bg'),
          }}
        >
          <Icon
            name={ICON[line.metric]}
            size={18}
            tone={line.metric === 'LST' ? 'brand.coral-deep' : 'brand.teal'}
          />
        </View>
        <AppText weight={700} style={{ flex: 1 }}>
          {line.short}
        </AppText>
        {line.period ? (
          <View
            style={{
              paddingHorizontal: space['2'],
              paddingVertical: 2,
              borderRadius: radius.pill,
              backgroundColor: colorAt('surface.sunken'),
            }}
          >
            <AppText variant="label" tone="ink.600" scaleRole="compact">
              {t('env.observed_short', { period: line.period })}
            </AppText>
          </View>
        ) : null}
      </View>
      {shown ? (
        <View style={{ gap: 4 }}>
          {line.metric === 'LST' ? <ColorBar /> : <DotBar />}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText variant="label" tone="ink.600" scaleRole="compact">
              {t(`env.scale.${line.metric}.low` as CopyKey)}
            </AppText>
            <AppText variant="label" tone="ink.600" scaleRole="compact">
              {t(`env.scale.${line.metric}.high` as CopyKey)}
            </AppText>
          </View>
        </View>
      ) : (
        <AppText variant="label" tone="ink.600">
          {t(line.kind === 'no_tiles' ? 'env.no_tiles_short' : 'env.not_yet_short')}
        </AppText>
      )}
    </View>
  );
}

export function LegendNote({ testID }: { testID: string }) {
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={tSpeech('env.note_short')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space['1'] }}
    >
      <Icon name="information-outline" size={16} tone="ink.600" />
      <AppText variant="label" tone="ink.600">
        {t('env.note_short')}
      </AppText>
    </View>
  );
}

export function LegendBody({ lines, noteTestID }: { lines: LegendLine[]; noteTestID: string }) {
  return (
    <View style={{ gap: space['3'] }}>
      {lines.map((l, i) => (
        <View
          key={l.metric}
          style={
            i > 0
              ? {
                  borderTopWidth: 1,
                  borderTopColor: colorAt('line.divider'),
                  paddingTop: space['3'],
                }
              : undefined
          }
        >
          <LegendRow line={l} />
        </View>
      ))}
      <LegendNote testID={noteTestID} />
    </View>
  );
}
