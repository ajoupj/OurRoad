import type { RouteLevel } from '@modu/contracts';
import { t, tSpeech, type CopyKey } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Pressable, View } from 'react-native';
import { Icon } from '../../ui/Icon.tsx';
import { levelName, ROUTE_LEVEL_ORDER } from '../routes/level.ts';

export function RouteLevelForm(props: { value: RouteLevel; onChange: (next: RouteLevel) => void }) {
  const total = ROUTE_LEVEL_ORDER.length;
  return (
    <View
      testID="route-level"
      accessibilityRole="radiogroup"
      accessibilityLabel={t('route.level.title')}
      style={{ gap: space['2'] }}
    >
      <AppText variant="headline" accessibilityRole="header">
        {t('route.level.title')}
      </AppText>
      <View style={{ gap: space['2'] }}>
        {ROUTE_LEVEL_ORDER.map((l, i) => {
          const checked = props.value === l;
          const name = levelName(l);
          const detailKey = `route.level.${l}.detail` as CopyKey;
          return (
            <Pressable
              key={l}
              testID={`route-level-${l}`}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              aria-checked={checked}
              accessibilityLabel={`${name}, ${tSpeech(detailKey)}, ${t('route.position', { n: total, i: i + 1 })}`}
              onPress={() => props.onChange(l)}
              style={({ pressed }) => ({
                minHeight: size['primary-action'],
                flexDirection: 'row',
                alignItems: 'center',
                gap: space['3'],
                paddingHorizontal: space['4'],
                paddingVertical: space['3'],
                borderRadius: radius.card,
                borderWidth: checked ? 2 : 1.5,
                borderColor: colorAt(checked ? 'brand.teal' : 'line.control'),
                backgroundColor: colorAt(
                  checked ? 'brand.teal-bg' : pressed ? 'surface.sunken' : 'surface.card',
                ),
              })}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: radius.pill,
                  borderWidth: 2,
                  borderColor: colorAt(checked ? 'brand.teal' : 'ink.500'),
                  backgroundColor: colorAt('surface.card'),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {checked ? (
                  <View
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: radius.pill,
                      backgroundColor: colorAt('brand.teal'),
                    }}
                  />
                ) : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText weight={checked ? 700 : 600}>{`${name} `}</AppText>
                <AppText variant="label" tone="ink.600">
                  {t(detailKey)}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
      <View
        accessible
        accessibilityLabel={tSpeech('route.level.note')}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
      >
        <Icon name="information-outline" size={20} tone="ink.600" />
        <AppText testID="route-level-note" variant="label" tone="ink.600" style={{ flex: 1 }}>
          {t('route.level.note')}
        </AppText>
      </View>
    </View>
  );
}
