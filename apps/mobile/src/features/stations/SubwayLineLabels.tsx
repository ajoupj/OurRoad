import { color, radius, space } from '@modu/ui';
import { AppText, useColorAt } from '@modu/ui/native';
import { StyleSheet, View } from 'react-native';

export function canonicalSubwayLine(line: string): string {
  const name = line
    .normalize('NFKC')
    .replace(/[\s·]/g, '')
    .replace(/^수도권(?:전철)?/, '');
  if (name === '분당선') return '수인분당선';
  if (name === '중앙선') return '경의중앙선';
  return name;
}

// Deeper versions of the map hues keep the line name readable on a light badge.
export function subwayLinePalette(line: string): { ink: string; background: string } | undefined {
  const known = canonicalSubwayLine(line);
  return Object.hasOwn(color.subwayLine, known)
    ? color.subwayLine[known as keyof typeof color.subwayLine]
    : undefined;
}

export function SubwayLineLabels({ lines }: { lines: readonly string[] }) {
  const colorAt = useColorAt();
  return (
    <View style={styles.row}>
      {[...new Set(lines)].map((line) => {
        const colors = subwayLinePalette(line);
        return (
          <AppText
            key={line}
            variant="caption"
            weight={700}
            style={[
              styles.label,
              {
                color: colors?.ink ?? colorAt('ink.600'),
                backgroundColor: colors?.background ?? colorAt('surface.chip'),
              },
            ]}
          >
            {line}
          </AppText>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space['1'], minWidth: 0 },
  label: {
    maxWidth: '100%',
    paddingHorizontal: space['2'],
    paddingVertical: space['1'],
    borderRadius: radius.inner,
  },
});
