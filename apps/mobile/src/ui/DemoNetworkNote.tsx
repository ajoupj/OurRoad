import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { View } from 'react-native';
import { Icon } from './Icon.tsx';

export function DemoNetworkNote({ testID }: { testID: string }) {
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={t('route.demo_network')}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        padding: space['2'],
        borderRadius: radius.inner,
        backgroundColor: colorAt('status.info-bg'),
      }}
    >
      <Icon name="information-outline" size={20} tone="status.info-ink" />
      <AppText variant="label" tone="status.info-ink" style={{ flex: 1 }}>
        {t('route.demo_network_kw')}
      </AppText>
    </View>
  );
}
