import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, useReduceMotion } from '@modu/ui/native';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';

export interface DialogButton {
  text?: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

interface DialogRequest {
  title: string;
  message?: string;
  buttons: DialogButton[];
  selectableMessage?: boolean;
}

let current: DialogRequest | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const webDialog = {
  get: (): DialogRequest | null => current,
  show(
    title: string,
    message?: string,
    buttons?: DialogButton[],
    options?: { selectableMessage?: boolean },
  ) {
    current = {
      title: String(title ?? ''),
      ...(message ? { message: String(message) } : {}),
      buttons: buttons?.length ? buttons : [{ text: t('common.ok') }],
      selectableMessage: options?.selectableMessage,
    };
    emit();
  },
  close() {
    if (!current) return;
    current = null;
    emit();
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  },
};

export function pressDialogButton(
  b: DialogButton | undefined,
  request: DialogRequest | null = current,
): void {
  if (!request || current !== request) return;
  webDialog.close();
  b?.onPress?.();
}

export function WebDialogHost() {
  const req = useSyncExternalStore(webDialog.subscribe, webDialog.get, webDialog.get);
  const reduceMotion = useReduceMotion();
  const { height } = useWindowDimensions();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const cancel = req?.buttons.find((b) => b.style === 'cancel');
  useLayoutEffect(() => {
    if (!req || typeof document === 'undefined') return undefined;
    // The native-web modal activates its Escape handler after the entrance fade.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      pressDialogButton(cancel, req);
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [req, cancel]);
  useEffect(() => {
    if (!req) return;
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, [req]);
  if (!req) return null;
  const dismissible = !req.buttons.some((b) => b.style === 'destructive');
  const ordered = [...req.buttons.filter((b) => b.style !== 'cancel'), ...(cancel ? [cancel] : [])];
  return (
    <Modal
      transparent
      visible
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={() => pressDialogButton(cancel, req)}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
        onClick={dismissible ? () => pressDialogButton(cancel, req) : undefined}
        style={{
          flex: 1,
          backgroundColor: 'rgba(25,31,40,0.45)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: space['5'],
        }}
      />
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          alignItems: 'center',
          justifyContent: 'center',
          padding: space['5'],
        }}
      >
        <View
          testID="web-dialog"
          accessibilityRole="alert"
          style={{
            width: '100%',
            maxWidth: 380,
            backgroundColor: colorAt('surface.card'),
            borderRadius: radius.card,
            padding: space['5'],
            gap: space['4'],
          }}
        >
          <View
            ref={titleRef}
            accessible
            accessibilityLabel={
              req.message && !req.selectableMessage ? `${req.title}. ${req.message}` : req.title
            }
            style={{ gap: space['2'] }}
          >
            <AppText variant="headline">{req.title}</AppText>
            {req.message && !req.selectableMessage ? (
              <AppText tone="ink.600">{req.message}</AppText>
            ) : null}
          </View>
          {req.message && req.selectableMessage ? (
            <ScrollView style={{ maxHeight: height * 0.4 }}>
              <AppText selectable tone="ink.600">
                {req.message}
              </AppText>
            </ScrollView>
          ) : null}
          <View style={{ gap: space['2'] }}>
            {ordered.map((b, i) => {
              const primary = i === 0 && b.style !== 'cancel';
              const danger = b.style === 'destructive';
              return (
                <Pressable
                  key={`${i}-${b.text ?? ''}`}
                  testID={`web-dialog-button-${i}`}
                  accessibilityRole="button"
                  accessibilityLabel={b.text ?? t('common.ok')}
                  onPress={() => pressDialogButton(b, req)}
                  style={({ pressed }) => ({
                    minHeight: 52,
                    borderRadius: radius.control,
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingHorizontal: space['4'],
                    borderWidth: primary ? 0 : 1,
                    borderColor: colorAt('line.control'),
                    backgroundColor: colorAt(
                      primary
                        ? danger
                          ? 'status.danger'
                          : 'brand.route'
                        : pressed
                          ? 'surface.selected'
                          : 'surface.card',
                    ),
                    opacity: pressed && primary ? 0.85 : 1,
                  })}
                >
                  <AppText
                    weight={700}
                    tone={primary ? 'ink.inverse' : danger ? 'status.danger' : 'ink.900'}
                  >
                    {b.text ?? t('common.ok')}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}
