import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { View } from 'react-native';
import { ConditionSymbol, type ConditionKey } from '../../ui/ConditionSymbol.tsx';
import { Icon } from '../../ui/Icon.tsx';
import type { EnvChip, Phrase } from './present.ts';

const CHIP_CONDITION = {
  heat: 'HEAT_REFERENCE',
  green: 'PREFER_GREEN',
  shade: 'PREFER_SHADE',
} satisfies Record<Exclude<EnvChip['metric'], 'hot'>, ConditionKey>;

export function EnvChips(props: { chips: EnvChip[]; label: Phrase; testID?: string }) {
  return (
    <View
      testID={props.testID}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'], alignItems: 'center' }}
    >
      {props.chips.map((c) => (
        <View
          key={c.metric}
          testID={props.testID ? `${props.testID}-${c.metric}` : undefined}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            flexWrap: 'wrap',
            maxWidth: '100%',
            gap: space['1'],
            paddingHorizontal: space['3'],
            paddingVertical: space['1'],
            borderRadius: radius.pill,
            backgroundColor: colorAt('surface.sunken'),
          }}
        >
          {c.metric === 'hot' ? (
            <Icon name="white-balance-sunny" size={16} tone="brand.coral-deep" />
          ) : (
            <ConditionSymbol condition={CHIP_CONDITION[c.metric]} size={18} />
          )}
          <AppText variant="label" weight={700}>
            {c.value.screen}
          </AppText>
          {c.observed ? (
            <AppText variant="label" tone="ink.600">
              {c.observed.screen}
            </AppText>
          ) : null}
          {c.stale ? (
            <AppText variant="label" weight={700} tone="ink.600">
              {t('env.chip.stale')}
            </AppText>
          ) : null}
        </View>
      ))}
      <View
        style={{
          paddingHorizontal: space['2'],
          paddingVertical: 2,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: colorAt('line.control'),
        }}
      >
        <AppText variant="label" tone="ink.600">
          {props.label.screen}
        </AppText>
      </View>
    </View>
  );
}
