import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Icon, type IconName } from './Icon.tsx';

export function EmptyState(props: {
  icon: IconName;
  iconTone?: string;
  tone?: 'neutral' | 'ok';
  title: string;
  sub?: string;
  speech?: string;
  alert?: boolean;
  testID?: string;
  children?: ReactNode;
}) {
  return (
    <View style={{ alignItems: 'center', gap: space['3'], paddingVertical: space['6'] }}>
      <View
        style={{
          width: 88,
          height: 88,
          borderRadius: radius.pill,
          backgroundColor: colorAt(props.tone === 'ok' ? 'brand.teal-bg' : 'surface.sunken'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={props.icon} size={44} tone={props.iconTone ?? 'ink.600'} />
      </View>
      <View
        testID={props.testID}
        accessible
        accessibilityRole={props.alert ? 'alert' : undefined}
        accessibilityLabel={props.speech ?? [props.title, props.sub].filter(Boolean).join(', ')}
        style={{ alignItems: 'center', gap: space['1'] }}
      >
        <AppText variant="headline" style={{ textAlign: 'center' }}>
          {props.title}
        </AppText>
        {props.sub ? (
          <AppText tone="ink.600" style={{ textAlign: 'center' }}>
            {props.sub}
          </AppText>
        ) : null}
      </View>
      {props.children ? (
        <View style={{ alignSelf: 'stretch', gap: space['3'] }}>{props.children}</View>
      ) : null}
    </View>
  );
}
