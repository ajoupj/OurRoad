import { t } from '@modu/copy';
import { colorAt, size } from '@modu/ui';
import { AppText, useIsLargeLayout } from '@modu/ui/native';
import { useIsFocused } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import type { ReactNode } from 'react';
import { Platform, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';

const icon =
  (outline: IconName, filled: IconName) =>
  ({ focused }: { focused: boolean }) => (
    <View
      style={{
        width: 56,
        height: 30,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: focused ? colorAt('surface.selected') : 'transparent',
      }}
    >
      <Icon
        name={focused ? filled : outline}
        size={24}
        tone={focused ? 'brand.route' : 'ink.500'}
      />
    </View>
  );

const label =
  (key: 'tab.map' | 'tab.bus' | 'tab.favorites' | 'tab.settings') =>
  ({ focused }: { focused: boolean }) => (
    <AppText
      variant="label"
      scaleRole="compact"
      weight={focused ? 700 : 500}
      tone={focused ? 'brand.route-ink' : 'ink.600'}
    >
      {t(key)}
    </AppText>
  );

export const unstable_settings = { initialRouteName: 'map' };

const hiddenTabStyle = { visibility: 'hidden' } as ViewStyle;

function WebTabScreen({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  return (
    <View aria-hidden={!focused} style={[{ flex: 1 }, !focused && hiddenTabStyle]}>
      {children}
    </View>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const large = useIsLargeLayout();
  const bar = size['tab-bar'] + (large ? 14 : 0);
  return (
    <Tabs
      backBehavior="history"
      screenLayout={
        Platform.OS === 'web'
          ? ({ children }) => <WebTabScreen>{children}</WebTabScreen>
          : undefined
      }
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          height: bar + insets.bottom,
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom, 6),
          backgroundColor: colorAt('surface.card'),
          borderTopColor: colorAt('line.divider'),
        },
        tabBarItemStyle: { minHeight: size['touch-min-android-dp'], justifyContent: 'center' },
      }}
    >
      <Tabs.Screen
        name="map"
        options={{
          title: t('tab.map'),
          tabBarLabel: label('tab.map'),
          tabBarIcon: icon('map-outline', 'map'),
        }}
      />
      <Tabs.Screen
        name="bus"
        options={{
          title: t('tab.bus'),
          tabBarLabel: label('tab.bus'),
          tabBarIcon: icon('bus', 'bus'),
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('tab.favorites'),
          tabBarLabel: label('tab.favorites'),
          tabBarIcon: icon('star-outline', 'star'),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t('tab.settings'),
          tabBarLabel: label('tab.settings'),
          tabBarIcon: icon('cog-outline', 'cog'),
        }}
      />
    </Tabs>
  );
}
