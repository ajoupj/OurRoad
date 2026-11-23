import { t } from '@modu/copy';
import { colorAt, elevation, radius, size, space } from '@modu/ui';
import { AppText, useMotionDuration } from '@modu/ui/native';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  type PanResponderInstance,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Icon } from './Icon.tsx';
import { guardClickAfterDrag } from './web-drag-click.ts';

const FLING_VY = 0.5;
const DRAG_SLOP = 6;
const SHEET_EASING = Easing.bezier(0.2, 0, 0, 1);
const WEB_NO_SELECT = { userSelect: 'none' } as unknown as ViewStyle;
const WEB_HIDDEN = { visibility: 'hidden' } as unknown as ViewStyle;
const WEB_CLIP = { top: 0, overflow: 'clip' } as unknown as ViewStyle;
const WEB_SCROLL = { overscrollBehavior: 'contain' } as unknown as ViewStyle;
const HIDDEN = {
  importantForAccessibility: 'no-hide-descendants' as const,
  accessibilityElementsHidden: true,
  'aria-hidden': true,
};
const WEB_DRAG = {
  cursor: 'grab',
  touchAction: 'none',
  userSelect: 'none',
} as unknown as ViewStyle;

function disclosureStyle({ pressed }: { pressed: boolean }): ViewStyle {
  return {
    minHeight: size['touch-min-android-dp'],
    minWidth: size['touch-min-android-dp'],
    paddingHorizontal: space['3'],
    borderRadius: radius.pill,
    backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space['1'],
  };
}

class SheetDrag {
  stops: number[] = [0];
  level = 0;
  duration = 0;
  current = 0;
  scrollY = 0;
  private gesture: { start: number; min: number; max: number } | null = null;
  private destination: number | null = null;
  readonly clickGuard = { dragged: false };
  private onLevel: (level: number) => void = () => undefined;
  get min() {
    return this.stops[0]!;
  }
  get max() {
    return this.stops[this.stops.length - 1]!;
  }
  get expanded() {
    return this.stops.length > 1 && this.level === this.stops.length - 1;
  }
  readonly header: PanResponderInstance;
  readonly body: PanResponderInstance;

  constructor(readonly height: Animated.Value) {
    this.header = this.pan(() => true);
    this.body = this.pan((dy) => !this.expanded || (this.scrollY <= 0 && dy > 0));
  }

  trackHeight() {
    const subscription = this.height.addListener(({ value }) => {
      this.current = value;
    });
    return () => this.height.removeListener(subscription);
  }

  sync(stops: number[], level: number, duration: number) {
    this.stops = stops;
    this.level = level;
    this.duration = duration;
  }

  setOnLevel(onLevel: (level: number) => void) {
    this.onLevel = onLevel;
  }

  private target(vy: number): number {
    const s = this.stops;
    if (vy < -FLING_VY) return s.length - 1;
    if (vy > FLING_VY) return 0;
    let best = 0;
    s.forEach((h, i) => {
      if (Math.abs(h - this.current) < Math.abs(s[best]! - this.current)) best = i;
    });
    return best;
  }

  scrolled(y: number) {
    this.scrollY = y;
  }

  private placed = false;

  settle(to: number, snap = false) {
    if (this.gesture) return;
    const immediate = snap || this.duration === 0 || !this.placed;
    if (this.destination === to && (!immediate || this.current === to)) return;
    this.destination = to;
    if (immediate || this.current === to) {
      this.placed = to > 0;
      this.height.setValue(to);
      return;
    }
    Animated.timing(this.height, {
      toValue: to,
      duration: this.duration,
      easing: SHEET_EASING,
      useNativeDriver: false,
    }).start();
  }

  stop() {
    this.gesture = null;
    this.destination = null;
    this.height.stopAnimation();
  }

  private pan(wants: (dy: number) => boolean): PanResponderInstance {
    const shouldClaim = (dx: number, dy: number) =>
      Math.abs(dy) > DRAG_SLOP && Math.abs(dy) > Math.abs(dx) && wants(dy);
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) => shouldClaim(g.dx, g.dy),
      onMoveShouldSetPanResponder: (_e, g) => shouldClaim(g.dx, g.dy),
      onPanResponderGrant: () => {
        this.clickGuard.dragged = true;
        this.destination = null;
        const { min, max } = this;
        this.height.stopAnimation((start) => {
          this.current = start;
          this.gesture = { start, min, max };
        });
      },
      onPanResponderMove: (_e, g) => {
        if (!this.gesture) return;
        const { start, min, max } = this.gesture;
        const next = Math.min(max, Math.max(min, start - g.dy));
        if (next !== this.current) this.height.setValue(next);
      },
      onPanResponderRelease: (_e, g) => {
        if (!this.gesture) return;
        this.gesture = null;
        const next = Math.abs(g.dy) <= DRAG_SLOP ? this.level : this.target(g.vy);
        this.settle(this.stops[next]!);
        if (next !== this.level) this.onLevel(next);
      },
      onPanResponderTerminate: () => {
        if (!this.gesture) return;
        this.gesture = null;
        this.settle(this.stops[this.level]!);
      },
      onPanResponderTerminationRequest: () => false,
    });
  }
}

export function Sheet(props: {
  title: string;
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  lowered?: boolean;
  onLoweredChange?: (next: boolean) => void;
  onLoweredHeight?: (h: number) => void;
  animatedHeight?: Animated.Value | undefined;
  presentation?: { progress: Animated.Value; phase: 'idle' | 'hidden' | 'restoring' };
  collapsedHeight?: number;
  collapsedBodyHeight?: number;
  maxCollapsedHeight?: number;
  bodyKey?: string;
  expandLabel?: string;
  showExpandToggle?: boolean;
  peek?: ReactNode;
  footer?: ReactNode;
  onCollapsedHeight?: (h: number) => void;
  maxHeight: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { onExpandedChange, onCollapsedHeight, onLoweredChange, onLoweredHeight } = props;
  const lowerable = onLoweredChange !== undefined;
  const [headerH, setHeaderH] = useState(0);
  const [peekH, setPeekH] = useState(0);
  const [footerH, setFooterH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const auto = props.collapsedHeight === undefined;
  const fixedHeight = headerH + (props.peek ? peekH : 0) + (props.footer ? footerH : 0);
  const previewLimit = Math.min(props.maxHeight, props.maxCollapsedHeight ?? props.maxHeight);
  const previewHeight = Math.max(
    0,
    Math.min(props.collapsedBodyHeight ?? 0, previewLimit - fixedHeight),
  );
  const collapsedHeight = auto
    ? headerH
      ? fixedHeight + previewHeight
      : 0
    : props.collapsedHeight!;
  const expandedHeight = Math.max(
    collapsedHeight,
    Math.min(props.maxHeight, fixedHeight + contentH || props.maxHeight),
  );
  const webOverlay =
    Platform.OS === 'web' && StyleSheet.flatten(props.style)?.position === 'absolute';
  const webLowerable = webOverlay && lowerable;
  const canExpand = !webLowerable || expandedHeight > collapsedHeight;
  const expanded = props.expanded && canExpand;
  const lowered = lowerable && props.lowered === true && !expanded;
  const toggleExpanded = canExpand ? expanded : !lowered;
  const bodyAvailable = expanded || (!lowered && (!auto || previewHeight > 0));
  const clippedPreview = auto && !expanded && previewHeight < (props.collapsedBodyHeight ?? 0);
  useEffect(() => {
    if (auto && collapsedHeight > 0) onCollapsedHeight?.(collapsedHeight);
  }, [auto, collapsedHeight, onCollapsedHeight]);
  const loweredHeight = lowerable && headerH > 0 && headerH < collapsedHeight ? headerH : 0;
  const canLower = loweredHeight > 0;
  const toggleLabel = expanded
    ? 'sheet.collapse'
    : lowered || canExpand
      ? 'sheet.expand'
      : 'sheet.lower';
  const toggleText =
    !expanded && canExpand && props.expandLabel ? props.expandLabel : t(toggleLabel);
  useEffect(() => {
    if (loweredHeight > 0) onLoweredHeight?.(loweredHeight);
  }, [loweredHeight, onLoweredHeight]);
  const stops = useMemo(
    () => [
      ...(loweredHeight > 0 ? [loweredHeight] : []),
      collapsedHeight,
      ...(expandedHeight > collapsedHeight ? [expandedHeight] : []),
    ],
    [collapsedHeight, expandedHeight, loweredHeight],
  );
  const base = canLower ? 1 : 0;
  const top = stops.length - 1;
  const level = lowered && canLower ? 0 : expanded ? top : base;
  const duration = useMotionDuration('base');
  const [drag] = useState(
    () =>
      new SheetDrag(
        props.animatedHeight ?? new Animated.Value(expanded ? expandedHeight : collapsedHeight),
      ),
  );
  useLayoutEffect(() => drag.scrolled(0), [drag, props.bodyKey]);
  const surface = useRef<ComponentRef<typeof View>>(null);
  const toggle = useRef<ComponentRef<typeof Pressable>>(null);
  const focusToggleOnLower = useRef(false);
  const target = stops[level] ?? collapsedHeight;
  const { phase: presentationPhase = 'idle', progress: presentationProgress } =
    props.presentation ?? {};
  const previousPresentationPhase = useRef<typeof presentationPhase>('idle');
  const [presentationTravel] = useState(() => new Animated.Value(0));
  // Keep web layout fixed while the sheet moves. Countertranslate its footer against the viewport.
  const webMotion = useMemo(
    () =>
      webOverlay
        ? {
            sheet: Animated.subtract(expandedHeight, drag.height),
            footer: Animated.subtract(drag.height, expandedHeight),
          }
        : null,
    [drag, expandedHeight, webOverlay],
  );

  useEffect(() => {
    const untrackHeight = drag.trackHeight();
    return () => {
      drag.stop();
      untrackHeight();
    };
  }, [drag]);
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !surface.current) return undefined;
    return guardClickAfterDrag(surface.current as unknown as HTMLElement, drag.clickGuard);
  }, [drag, webOverlay]);
  useLayoutEffect(() => {
    if (lowered && focusToggleOnLower.current) {
      focusToggleOnLower.current = false;
      (toggle.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    }
  }, [lowered]);

  useLayoutEffect(() => {
    if (previousPresentationPhase.current === presentationPhase) return;
    previousPresentationPhase.current = presentationPhase;
    if (presentationPhase === 'hidden') {
      drag.stop();
      presentationTravel.setValue(drag.current);
    } else if (presentationPhase === 'restoring') {
      // The sheet is fully off-screen. Apply the measured height before revealing it.
      drag.settle(target, true);
      presentationTravel.setValue(target);
    }
  }, [drag, presentationPhase, presentationTravel, target]);

  useEffect(() => {
    drag.setOnLevel((next) => {
      const nextExpanded = next === top && top > base;
      const nextLowered = base === 1 && next === 0;
      if (nextExpanded !== expanded) onExpandedChange(nextExpanded);
      if (nextLowered !== lowered) onLoweredChange?.(nextLowered);
    });
  }, [drag, top, base, expanded, lowered, onExpandedChange, onLoweredChange]);

  useEffect(() => {
    drag.sync(stops, level, duration);
    if (presentationPhase === 'idle') drag.settle(target);
  }, [drag, stops, level, duration, target, presentationPhase]);

  const presentationStyle = useMemo(
    () =>
      presentationProgress && {
        transform: [{ translateY: Animated.multiply(presentationProgress, presentationTravel) }],
      },
    [presentationProgress, presentationTravel],
  );
  const hiddenProps =
    presentationPhase !== 'idle'
      ? { ...HIDDEN, pointerEvents: 'none' as const, ...(webOverlay ? { inert: true } : null) }
      : null;
  const loweredProps = lowered ? { ...HIDDEN, ...(webOverlay ? { inert: true } : null) } : null;
  const sheet = (
    <Animated.View
      ref={surface}
      testID={props.testID}
      {...(!webMotion ? hiddenProps : null)}
      style={[
        {
          overflow: 'hidden',
          backgroundColor: colorAt('surface.card'),
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          borderWidth: 1,
          borderBottomWidth: 0,
          borderColor: colorAt('line.card'),
          boxShadow: elevation.sheet,
        },
        webMotion
          ? {
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: expandedHeight,
              transform: [{ translateY: webMotion.sheet }],
            }
          : [{ height: drag.height }, props.style, presentationStyle],
      ]}
    >
      <View
        testID={props.testID ? `${props.testID}-header` : undefined}
        {...drag.header.panHandlers}
        onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)}
        style={Platform.OS === 'web' ? WEB_DRAG : null}
      >
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={{ alignItems: 'center', paddingTop: space['2'], paddingBottom: space['1'] }}
        >
          <View
            testID={props.testID ? `${props.testID}-grabber` : undefined}
            style={{
              width: 44,
              height: 5,
              borderRadius: radius.pill,
              backgroundColor: colorAt('line.grabber'),
            }}
          />
        </View>
        <View
          style={{
            minHeight: size['touch-min-android-dp'],
            paddingLeft: space['5'],
            paddingRight: space['3'],
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <AppText variant="headline" accessibilityRole="header" style={{ flexShrink: 1 }}>
            {props.title}
          </AppText>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {canLower && canExpand && !expanded && !lowered ? (
              <Pressable
                testID={props.testID ? `${props.testID}-lower` : undefined}
                accessibilityRole="button"
                accessibilityLabel={`${t('sheet.lower')}, ${props.title}`}
                onPress={(event) => {
                  focusToggleOnLower.current =
                    webLowerable &&
                    document.activeElement === (event.currentTarget as unknown as HTMLElement);
                  onLoweredChange?.(true);
                }}
                style={disclosureStyle}
              >
                <AppText variant="label" scaleRole="compact" tone="ink.600">
                  {t('sheet.lower')}
                </AppText>
                <Icon name="chevron-double-down" tone="ink.600" />
              </Pressable>
            ) : null}
            {canLower || (canExpand && (props.showExpandToggle !== false || clippedPreview)) ? (
              <Pressable
                ref={toggle}
                testID={
                  props.testID
                    ? `${props.testID}-${toggleLabel === 'sheet.lower' ? 'lower' : 'toggle'}`
                    : undefined
                }
                accessibilityRole="button"
                accessibilityLabel={`${toggleText}, ${props.title}`}
                accessibilityState={{ expanded: toggleExpanded }}
                aria-expanded={toggleExpanded}
                onPress={() => {
                  if (lowered) onLoweredChange?.(false);
                  else if (canExpand) onExpandedChange(!expanded);
                  else onLoweredChange?.(true);
                }}
                style={disclosureStyle}
              >
                <AppText variant="label" scaleRole="compact" tone="ink.600">
                  {toggleText}
                </AppText>
                <Icon
                  name={
                    toggleLabel === 'sheet.lower'
                      ? 'chevron-double-down'
                      : expanded
                        ? 'chevron-down'
                        : 'chevron-up'
                  }
                  tone="ink.600"
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
      {props.peek ? (
        <View
          {...drag.header.panHandlers}
          {...loweredProps}
          pointerEvents={lowered ? 'none' : 'auto'}
          onLayout={(e) => setPeekH(e.nativeEvent.layout.height)}
          style={[
            { paddingHorizontal: space['5'], paddingBottom: space['3'], gap: space['3'] },
            Platform.OS === 'web' ? WEB_DRAG : null,
          ]}
        >
          {props.peek}
        </View>
      ) : null}
      <View
        testID={props.testID ? `${props.testID}-body` : undefined}
        style={[
          { flex: 1, minHeight: 0, overflow: 'hidden' },
          Platform.OS === 'web'
            ? bodyAvailable || webLowerable
              ? WEB_NO_SELECT
              : WEB_HIDDEN
            : null,
        ]}
        {...drag.body.panHandlers}
        {...(!bodyAvailable ? HIDDEN : null)}
        {...(webLowerable && !bodyAvailable ? { inert: true } : null)}
        pointerEvents={bodyAvailable ? 'auto' : 'none'}
      >
        <ScrollView
          key={props.bodyKey}
          style={[{ flex: 1 }, webMotion && WEB_SCROLL]}
          scrollEnabled={expanded}
          showsVerticalScrollIndicator={expanded}
          scrollEventThrottle={16}
          onScroll={(e) => {
            drag.scrolled(e.nativeEvent.contentOffset.y);
          }}
          onContentSizeChange={(_w, h) => setContentH(h)}
          contentContainerStyle={{
            paddingHorizontal: space['5'],
            paddingTop: space['1'],
            paddingBottom: space['6'],
            gap: space['5'],
          }}
        >
          {props.children}
        </ScrollView>
      </View>
      {props.footer ? (
        <Animated.View
          {...loweredProps}
          pointerEvents={lowered ? 'none' : 'auto'}
          onLayout={(e) => setFooterH(e.nativeEvent.layout.height)}
          style={[
            {
              paddingHorizontal: space['5'],
              paddingVertical: space['3'],
              gap: space['2'],
              borderTopWidth: 1,
              borderTopColor: colorAt('line.divider'),
              backgroundColor: colorAt('surface.card'),
            },
            webMotion && { transform: [{ translateY: webMotion.footer }] },
            lowered && webMotion && WEB_HIDDEN,
          ]}
        >
          {props.footer}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
  return webMotion ? (
    <Animated.View
      pointerEvents="box-none"
      {...hiddenProps}
      style={[WEB_CLIP, props.style, presentationStyle]}
    >
      {sheet}
    </Animated.View>
  ) : (
    sheet
  );
}

export function SheetSection(props: { title: string; children: ReactNode; testID?: string }) {
  return (
    <View testID={props.testID} style={{ gap: space['2'] }}>
      <AppText variant="label" weight={700} tone="ink.600" accessibilityRole="header">
        {props.title}
      </AppText>
      {props.children}
    </View>
  );
}
