import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import type { Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton } from '../../ui/BackButton.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';

export interface ScaffoldProps {
  step?: 1 | 2 | 3;
  title: string;
  sub?: string;
  subSpeech?: string;
  subIcon?: IconName;
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  backTo?: Href;
  onBack?: () => void;
  surface?: 'bg' | 'card';
  titleAction?: ReactNode;
  fill?: boolean;
}

export function Scaffold({
  step,
  title,
  sub,
  subSpeech,
  subIcon,
  header,
  children,
  footer,
  backTo,
  onBack,
  surface = 'bg',
  titleAction,
  fill = false,
}: ScaffoldProps) {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);
  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{
        flex: 1,
        backgroundColor: colorAt(surface === 'card' ? 'surface.card' : 'surface.bg'),
      }}
    >
      <ScrollView
        contentContainerStyle={{
          padding: space['5'],
          gap: space['4'],
          ...(fill ? { flexGrow: 1 } : null),
        }}
      >
        {backTo ? <BackButton testID="screen-back" fallback={backTo} onPress={onBack} /> : null}
        {header}
        {step ? <StepBar step={step} /> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={title}
            style={{ flex: 1 }}
          >
            <AppText variant="title">{title}</AppText>
          </View>
          {titleAction}
        </View>
        {sub ? (
          <View
            accessible
            accessibilityLabel={subSpeech ?? sub}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}
          >
            {subIcon ? <Icon name={subIcon} size={20} tone="ink.600" /> : null}
            <AppText tone="ink.600" style={{ flexShrink: 1 }}>
              {sub}
            </AppText>
          </View>
        ) : null}
        {children}
      </ScrollView>
      {footer ? (
        <View
          style={{
            paddingHorizontal: space['5'],
            paddingVertical: space['4'],
            borderTopWidth: 1,
            borderTopColor: colorAt('line.divider'),
            backgroundColor: colorAt('surface.card'),
          }}
        >
          {footer}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ gap: space['2'], marginTop: space['2'] }}>
      {title ? (
        <AppText variant="headline" accessibilityRole="header">
          {title}
        </AppText>
      ) : null}
      <View
        style={{
          backgroundColor: colorAt('surface.card'),
          borderRadius: radius.card,
          borderWidth: 1,
          borderColor: colorAt('line.card'),
          overflow: 'hidden',
        }}
      >
        {children}
      </View>
    </View>
  );
}

export function InfoBox({
  text,
  speech,
  testID,
}: {
  text: string;
  speech?: string;
  testID?: string;
}) {
  return (
    <View
      testID={testID}
      accessible={!!speech}
      accessibilityLabel={speech}
      style={{
        backgroundColor: colorAt('status.info-bg'),
        borderRadius: radius.inner,
        paddingVertical: space['3'],
        paddingHorizontal: space['4'],
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space['3'],
      }}
    >
      <View style={{ paddingTop: 3 }}>
        <Icon name="information-outline" size={20} tone="ink.600" />
      </View>
      <View style={{ flex: 1 }}>
        <AppText tone="status.info-ink">{text}</AppText>
      </View>
    </View>
  );
}

export function ErrorLine({ text }: { text: string }) {
  return (
    <AppText accessibilityRole="alert" accessibilityLiveRegion="assertive" tone="status.danger">
      {text}
    </AppText>
  );
}

function StepBar({ step }: { step: 1 | 2 | 3 }) {
  return (
    <View
      accessible
      accessibilityLabel={tSpeech('onb.step', { n: step })}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space['3'] }}
    >
      <View style={{ flex: 1, flexDirection: 'row', gap: space['1'] }}>
        {[1, 2, 3].map((n) => (
          <View
            key={n}
            style={{
              flex: 1,
              height: 6,
              borderRadius: radius.pill,
              backgroundColor: colorAt(n <= step ? 'brand.teal' : 'surface.sunken'),
            }}
          />
        ))}
      </View>
      <AppText variant="label" weight={700} tone="ink.600">
        {t('onb.step', { n: step })}
      </AppText>
    </View>
  );
}
