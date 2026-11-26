import { radius, size, space } from '@modu/ui';
import { AppText, useColorAt, useLayoutScale } from '@modu/ui/native';
import type { Href } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { isScreenReaderEnabled } from '../platform/a11y.ts';
import { BackButton } from './BackButton.tsx';
import { floatSurface } from './float.ts';
import { Sheet } from './Sheet.tsx';

export interface MapInset {
  top: number;
  bottom: number;
}

export function MapSheetScreen(props: {
  title: string;
  titleSpeech?: string;
  head?: ReactNode;
  backTo: Href;
  onBack?: () => void;
  map: (inset: MapInset) => ReactNode;
  top?: ReactNode;
  sheetTitle: string;
  peek: ReactNode;
  footer?: ReactNode;
  initialSheetHeight?: number;
  children?: ReactNode;
  testID?: string;
  expandForScreenReader?: boolean;
}) {
  const colorAt = useColorAt();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const layoutScale = useLayoutScale();
  const [expanded, setExpanded] = useState(false);
  const [measuredScreenH, setScreenH] = useState(0);
  const [headH, setHeadH] = useState(0);
  const [topH, setTopH] = useState(0);
  const [measuredSheetH, setSheetH] = useState<number>();
  const maxHeight = Math.max(
    0,
    (measuredScreenH || windowHeight) -
      (topH || headH || insets.top + size['touch-min-android-dp']) -
      space['2'],
  );
  const initialCollapsedHeight = Math.min(
    maxHeight,
    Math.ceil((props.initialSheetHeight ?? 216) * layoutScale) + insets.bottom,
  );

  useEffect(() => {
    if (titleRef.current && !props.head) {
      AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    }
    let alive = true;
    void isScreenReaderEnabled().then((on) => {
      if (alive && on && props.expandForScreenReader !== false) setExpanded(true);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View
      testID={props.testID}
      style={{ flex: 1, backgroundColor: colorAt('surface.map-base') }}
      onLayout={(e) => setScreenH(e.nativeEvent.layout.height)}
    >
      {props.map({ top: topH, bottom: measuredSheetH ?? initialCollapsedHeight })}

      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        onLayout={(e) => setTopH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3 }}
      >
        <View
          pointerEvents="box-none"
          onLayout={(e) => setHeadH(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: space['2'],
            paddingHorizontal: space['3'],
            paddingTop: space['2'],
          }}
        >
          <BackButton
            floating
            fallback={props.backTo}
            onPress={props.onBack}
            testID="screen-back"
          />
          {props.head ? (
            <>
              <View
                ref={titleRef}
                accessible
                accessibilityRole="header"
                accessibilityLabel={props.titleSpeech ?? props.title}
                style={{ position: 'absolute', top: 0, left: 0, width: 1, height: 1 }}
              />
              <View style={{ flex: 1 }}>{props.head}</View>
            </>
          ) : (
            <View
              ref={titleRef}
              accessible
              accessibilityRole="header"
              accessibilityLabel={props.titleSpeech ?? props.title}
              style={{
                ...floatSurface(),
                flexShrink: 1,
                minHeight: size['touch-min-android-dp'],
                justifyContent: 'center',
                paddingHorizontal: space['4'],
                borderRadius: radius.pill,
              }}
            >
              <AppText variant="headline">{props.title}</AppText>
            </View>
          )}
        </View>
        {props.top ? (
          <View
            pointerEvents="box-none"
            style={{ paddingHorizontal: space['3'], paddingTop: space['2'], gap: space['2'] }}
          >
            {props.top}
          </View>
        ) : null}
      </SafeAreaView>

      <Sheet
        testID={props.testID ? `${props.testID}-sheet` : 'map-sheet'}
        title={props.sheetTitle}
        expanded={expanded}
        onExpandedChange={setExpanded}
        onTargetHeightChange={setSheetH}
        initialCollapsedHeight={initialCollapsedHeight}
        maxHeight={maxHeight}
        peek={props.peek}
        footer={
          props.footer ? (
            <View style={{ gap: space['2'], paddingBottom: insets.bottom }}>{props.footer}</View>
          ) : undefined
        }
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 4 }}
      >
        {props.children}
      </Sheet>
    </View>
  );
}
