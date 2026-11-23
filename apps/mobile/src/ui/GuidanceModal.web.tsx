import { colorAt, radius, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { useLayoutEffect, useRef, type ComponentRef } from 'react';
import { View } from 'react-native';
import { AlertFlash } from './AlertFlash.tsx';
import { TONE, type BannerTone } from './guidance-tone.ts';
import { Icon, type IconName } from './Icon.tsx';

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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const c = TONE[props.tone];
  const { visible, onRequestClose } = props;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!visible || !dialog) return undefined;
    dialog.showModal();
    (titleRef.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    return () => dialog.close();
  }, [visible]);
  if (!visible) return null;
  const titleId = `${props.testID ?? 'guidance'}-title`;
  return (
    <dialog
      ref={dialogRef}
      data-guidance-dialog
      data-testid={props.testID}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onRequestClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        maxWidth: 'none',
        maxHeight: 'none',
        border: 0,
        padding: 0,
        margin: 0,
        background: 'transparent',
      }}
    >
      <style>{`[data-guidance-dialog]::backdrop { background: ${colorAt('ink.900')}; opacity: 0.55; }`}</style>
      <View
        style={{
          minHeight: '100%',
          justifyContent: props.big ? 'center' : 'flex-end',
          padding: space['4'],
        }}
      >
        {props.flash ? <AlertFlash testID="guidance-flash" active={props.visible} /> : null}
        <View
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
          <View ref={titleRef} nativeID={titleId} tabIndex={-1} accessibilityRole="header">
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
    </dialog>
  );
}
