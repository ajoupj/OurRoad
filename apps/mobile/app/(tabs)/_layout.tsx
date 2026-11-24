import { t } from '@modu/copy';
import { colorAt, renderedFontSize, size, typeRole } from '@modu/ui';
import { AppText, useTextScale } from '@modu/ui/native';
import { useIsFocused } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import { useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';

const TAB_ICON_HEIGHT = 30;
const BAR_PADDING = 6;
const TAB_BUTTON_PADDING = 5; // Expo Router pads its below-icon tab buttons by 5 on each side.
type TabTitle = 'tab.map' | 'tab.bus' | 'tab.favorites' | 'tab.settings';

const icon =
  (outline: IconName, filled: IconName) =>
  ({ focused }: { focused: boolean }) => (
    <View
      style={{
        width: 56,
        height: TAB_ICON_HEIGHT,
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
  (key: TabTitle, onHeight: (key: TabTitle, height: number) => void) =>
  ({ focused }: { focused: boolean }) => (
    <AppText
      variant="label"
      scaleRole="compact"
      weight={focused ? 700 : 500}
      tone={focused ? 'brand.route-ink' : 'ink.600'}
      onLayout={({ nativeEvent }) => onHeight(key, nativeEvent.layout.height)}
      style={{ alignSelf: 'stretch', flexShrink: 0, textAlign: 'center' }}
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
  const scale = useTextScale();
  const { fontScale } = useWindowDimensions();
  const [labelHeights, setLabelHeights] = useState<Partial<Record<TabTitle, number>>>({});
  const onLabelHeight = (key: TabTitle, height: number) => {
    const rounded = Math.ceil(height);
    setLabelHeights((current) =>
      current[key] === rounded ? current : { ...current, [key]: rounded },
    );
  };
  const lineHeight = renderedFontSize(typeRole('label').line, scale, 'compact', fontScale);
  const labelHeight = Math.ceil(Math.max(lineHeight, ...Object.values(labelHeights)));
  const bar = Math.max(
    size['tab-bar'],
    TAB_ICON_HEIGHT +
      labelHeight +
      2 * (BAR_PADDING + TAB_BUTTON_PADDING) +
      StyleSheet.hairlineWidth,
  );
  return (
    <Tabs
      backBehavior="history"
      detachInactiveScreens={Platform.OS === 'android' ? false : undefined}
      screenLayout={
        Platform.OS === 'web'
          ? ({ children }) => <WebTabScreen>{children}</WebTabScreen>
          : undefined
      }
      screenOptions={{
        headerShown: false,
        tabBarLabelPosition: 'below-icon',
        tabBarIconStyle: { height: TAB_ICON_HEIGHT },
        tabBarStyle: {
          zIndex: 1,
          height: bar + insets.bottom,
          paddingTop: BAR_PADDING,
          paddingBottom: BAR_PADDING + insets.bottom,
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
          tabBarLabel: label('tab.map', onLabelHeight),
          tabBarIcon: icon('map-outline', 'map'),
        }}
      />
      <Tabs.Screen
        name="bus"
        options={{
          title: t('tab.bus'),
          tabBarButtonTestID: 'tab-transit',
          tabBarLabel: label('tab.bus', onLabelHeight),
          tabBarIcon: icon('bus', 'bus'),
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('tab.favorites'),
          tabBarLabel: label('tab.favorites', onLabelHeight),
          tabBarIcon: icon('star-outline', 'star'),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t('tab.settings'),
          tabBarLabel: label('tab.settings', onLabelHeight),
          tabBarIcon: icon('cog-outline', 'cog'),
        }}
      />
    </Tabs>
  );
}
