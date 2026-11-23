import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { useEffect, useRef, type ComponentRef } from 'react';
import { useEffect as useKeyEffect } from 'react';
import { View, type ViewStyle } from 'react-native';
import { AlertFlash } from './AlertFlash.tsx';
import { TONE, type BannerTone } from './guidance-tone.ts';
import { Icon, type IconName } from './Icon.tsx';

const FIXED = { position: 'fixed' } as unknown as ViewStyle;

export interface ModalAction {
  label: string;
  onPress: () => void;
  testID?: string;
}

export function GuidanceModal(props: {
  visible: boolean;
  tone: BannerTone;
  icon: IconName;
  title: string;
  body?: string;
  primary: ModalAction;
  secondary?: ModalAction;
  onRequestClose: () => void;
  big?: boolean;
  flash?: boolean;
  testID?: string;
}) {
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const c = TONE[props.tone];
  const { visible, onRequestClose } = props;
  useEffect(() => {
    const el = titleRef.current as unknown as { focus?: () => void } | null;
    if (visible) el?.focus?.();
  }, [visible]);
  useKeyEffect(() => {
    if (!visible) return undefined;
    const onKey = (e: { key: string }) => {
      if (e.key === 'Escape') onRequestClose();
    };
    const doc = globalThis as unknown as {
      addEventListener(t: string, f: (e: { key: string }) => void): void;
      removeEventListener(t: string, f: (e: { key: string }) => void): void;
    };
    doc.addEventListener('keydown', onKey);
    return () => doc.removeEventListener('keydown', onKey);
  }, [visible, onRequestClose]);
  if (!visible) return null;
  const titleId = `${props.testID ?? 'guidance'}-title`;
  return (
    <View style={[FIXED, { top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000 }]}>
      <View
        style={{
          flex: 1,
          justifyContent: props.big ? 'center' : 'flex-end',
          padding: space['4'],
        }}
      >
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: colorAt('ink.900'),
            opacity: 0.55,
          }}
        />
        {props.flash ? <AlertFlash testID="guidance-flash" active={props.visible} /> : null}
        <View
          testID={props.testID}
          aria-modal
          role="alertdialog"
          aria-labelledby={titleId}
          style={{
            width: '100%',
            maxWidth: 480,
            alignSelf: 'center',
            gap: space['4'],
            padding: space['6'],
            borderRadius: radius.sheet,
            backgroundColor: colorAt('surface.card'),
            borderTopWidth: 6,
            borderTopColor: colorAt(c.border),
            minHeight: props.big ? 320 : undefined,
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: radius.pill,
              backgroundColor: colorAt(c.bg),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name={props.icon} size={32} tone={c.icon} />
          </View>
          <View ref={titleRef} nativeID={titleId} accessible focusable accessibilityRole="header">
            <AppText variant={props.big ? 'title' : 'sheet-title'}>{props.title}</AppText>
          </View>
          {props.body ? <AppText>{props.body}</AppText> : null}
          <View style={{ gap: space['3'], marginTop: space['2'] }}>
            <Button
              testID={props.primary.testID}
              label={props.primary.label}
              onPress={props.primary.onPress}
            />
            {props.secondary ? (
              <Button
                testID={props.secondary.testID}
                variant="secondary"
                label={props.secondary.label}
                onPress={props.secondary.onPress}
              />
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}
