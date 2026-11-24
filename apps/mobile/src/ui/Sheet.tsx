import { t } from '@modu/copy';
import { elevation, radius, size, space } from '@modu/ui';
import { AppText, useColorAt, useLayoutScale, useMotionDuration } from '@modu/ui/native';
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
const SETTLE_GRACE_MS = 100;
const SHEET_EASING = Easing.bezier(0.2, 0, 0, 1);
const WEB_NO_SELECT = { userSelect: 'none' } as unknown as ViewStyle;
const WEB_HIDDEN = { visibility: 'hidden' } as unknown as ViewStyle;
const WEB_CLIP = { top: 0, overflow: 'clip' } as unknown as ViewStyle;
const NATIVE_CLIP = { top: 0, overflow: 'hidden' } as const;
const WEB_SCROLL = { overscrollBehavior: 'contain' } as unknown as ViewStyle;
const CLIPPED_CONTENT = { flex: 1, minHeight: 0, overflow: 'hidden' } as const;
const BODY_CONTENT = {
  paddingHorizontal: space['5'],
  paddingTop: space['1'],
  paddingBottom: space['6'],
  gap: space['5'],
};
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

class SheetDrag {
  stops: number[] = [0];
  level = 0;
  duration = 0;
  current = 0;
  scrollY = 0;
  private gesture: { start: number; min: number; max: number; moved: boolean } | null = null;
  private destination: { height: number } | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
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

  constructor(
    readonly height: Animated.Value,
    private readonly nativeMotion: boolean,
  ) {
    this.header = this.pan(() => true);
    this.body = this.pan((dy) => !this.expanded || (this.scrollY <= 0 && dy > 0));
  }

  trackHeight() {
    const subscription = this.height.addListener(({ value }) => {
      if (!this.gesture?.moved) this.current = value;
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

  private cancelSettle() {
    this.destination = null;
    clearTimeout(this.settleTimer);
    this.settleTimer = undefined;
  }

  settle(to: number, snap = false) {
    if (this.gesture) return;
    const immediate = snap || this.duration === 0 || !this.placed;
    if (this.destination?.height === to && (!immediate || this.current === to)) return;
    this.cancelSettle();
    const destination = { height: to };
    this.destination = destination;
    if (immediate || this.current === to) {
      this.placed = to > 0;
      this.height.setValue(to);
      return;
    }
    const motion = Animated.timing(this.height, {
      toValue: to,
      duration: this.duration,
      easing: SHEET_EASING,
      useNativeDriver: this.nativeMotion,
    });
    if (!this.nativeMotion) {
      motion.start();
      return;
    }
    let completed = false;
    const complete = (finished: boolean) => {
      if (completed || this.destination !== destination) return;
      completed = true;
      clearTimeout(this.settleTimer);
      this.settleTimer = undefined;
      this.current = to;
      if (!finished) this.height.setValue(to);
    };
    // An interrupted native animation must not leave the panel between its available heights.
    this.settleTimer = setTimeout(() => complete(false), this.duration + SETTLE_GRACE_MS);
    motion.start(({ finished }) => complete(finished));
  }

  stop() {
    this.gesture = null;
    this.cancelSettle();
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
        this.cancelSettle();
        const { min, max } = this;
        const gesture = { start: this.current, min, max, moved: false };
        this.gesture = gesture;
        this.height.stopAnimation((start) => {
          // The native value can arrive after a gesture has already moved or ended.
          if (this.gesture !== gesture || gesture.moved) return;
          this.current = start;
          gesture.start = start;
        });
      },
      onPanResponderMove: (_e, g) => {
        if (!this.gesture) return;
        const { start, min, max } = this.gesture;
        this.gesture.moved = true;
        const next = Math.min(max, Math.max(min, start - g.dy));
        if (next === this.current) return;
        this.current = next;
        this.height.setValue(next);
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
  initialCollapsedHeight?: number | undefined;
  collapsedBodyHeight?: number;
  maxCollapsedHeight?: number;
  bodyKey?: string;
  expandLabel?: string;
  showExpandToggle?: boolean;
  peek?: ReactNode;
  footer?: ReactNode;
  onCollapsedHeight?: (h: number) => void;
  onTargetHeightChange?: (h: number) => void;
  maxHeight: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const colorAt = useColorAt();
  const compactActions = useLayoutScale() >= 1.4;
  const actionText = compactActions ? 'caption' : 'label';
  const actionIconSize = compactActions ? 16 : 24;
  const disclosureStyle = ({ pressed }: { pressed: boolean }): ViewStyle => ({
    minHeight: size['touch-min-android-dp'],
    minWidth: size['touch-min-android-dp'],
    paddingHorizontal: compactActions ? space['2'] : space['3'],
    borderRadius: radius.pill,
    backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space['1'],
  });
  const {
    onExpandedChange,
    onCollapsedHeight,
    onLoweredChange,
    onLoweredHeight,
    onTargetHeightChange,
  } = props;
  const lowerable = onLoweredChange !== undefined;
  const [headerH, setHeaderH] = useState(0);
  const [peekH, setPeekH] = useState(0);
  const [footerH, setFooterH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const auto = props.collapsedHeight === undefined;
  const absolute = StyleSheet.flatten(props.style)?.position === 'absolute';
  const webOverlay = Platform.OS === 'web' && absolute;
  const nativeOverlay = Platform.OS === 'android' && absolute;
  const fixedOverlay = webOverlay || nativeOverlay;
  const controlsHeight = headerH + (props.footer ? footerH : 0);
  const peekHeight = props.peek ? peekH : 0;
  const fixedHeight = controlsHeight + peekHeight;
  // Keep the header, footer and a scrollable touch target usable on short Android screens.
  const maxHeight =
    nativeOverlay && headerH > 0
      ? Math.max(
          props.maxHeight,
          controlsHeight + Math.min(peekHeight, size['touch-min-android-dp']),
        )
      : props.maxHeight;
  const scrollPeek = nativeOverlay && peekHeight > 0 && fixedHeight > maxHeight;
  const previewLimit = Math.min(maxHeight, props.maxCollapsedHeight ?? maxHeight);
  const previewHeight = Math.max(
    0,
    Math.min(props.collapsedBodyHeight ?? 0, previewLimit - fixedHeight),
  );
  const measuredHeight = headerH
    ? nativeOverlay
      ? Math.min(maxHeight, fixedHeight + previewHeight)
      : fixedHeight + previewHeight
    : 0;
  const layoutPending =
    headerH === 0 || Boolean(props.peek && peekH === 0) || Boolean(props.footer && footerH === 0);
  const collapsedHeight =
    props.collapsedHeight ??
    (layoutPending && props.initialCollapsedHeight !== undefined
      ? Math.max(0, Math.min(props.initialCollapsedHeight, previewLimit))
      : measuredHeight);
  const expandedHeight = Math.max(
    collapsedHeight,
    Math.min(maxHeight, fixedHeight + contentH || maxHeight),
  );
  const webLowerable = webOverlay && lowerable;
  const canExpand = !webLowerable || expandedHeight > collapsedHeight;
  const expanded = props.expanded && canExpand;
  const lowered = lowerable && props.lowered === true && !expanded;
  const toggleExpanded = canExpand ? expanded : !lowered;
  const bodyAvailable = expanded || (!lowered && (!auto || previewHeight > 0));
  const scrollAvailable = bodyAvailable || (scrollPeek && !lowered);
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
        nativeOverlay,
      ),
  );
  useLayoutEffect(() => drag.scrolled(0), [drag, props.bodyKey]);
  const surface = useRef<ComponentRef<typeof View>>(null);
  const toggle = useRef<ComponentRef<typeof Pressable>>(null);
  const focusToggleOnLower = useRef(false);
  const target = stops[level] ?? collapsedHeight;
  useEffect(() => {
    if (target > 0) onTargetHeightChange?.(target);
  }, [onTargetHeightChange, target]);
  const { phase: presentationPhase = 'idle', progress: presentationProgress } =
    props.presentation ?? {};
  const previousPresentationPhase = useRef<typeof presentationPhase>('idle');
  const [presentationTravel] = useState(() => new Animated.Value(0));
  // Keep the sheet layout fixed while it moves and pin the footer to the viewport.
  const overlayMotion = useMemo(
    () =>
      fixedOverlay
        ? {
            sheet: Animated.subtract(expandedHeight, drag.height),
            footer: Animated.subtract(drag.height, expandedHeight),
          }
        : null,
    [drag, expandedHeight, fixedOverlay],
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
      presentationPhase !== 'idle' &&
      presentationProgress && {
        transform: [{ translateY: Animated.multiply(presentationProgress, presentationTravel) }],
      },
    [presentationPhase, presentationProgress, presentationTravel],
  );
  const hiddenProps =
    presentationPhase !== 'idle'
      ? { ...HIDDEN, pointerEvents: 'none' as const, ...(webOverlay ? { inert: true } : null) }
      : null;
  const loweredProps = lowered ? { ...HIDDEN, ...(webOverlay ? { inert: true } : null) } : null;
  const peek = props.peek ? (
    <View
      {...(!scrollPeek ? drag.header.panHandlers : null)}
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
  ) : null;
  const sheet = (
    <Animated.View
      ref={surface}
      testID={props.testID}
      {...(!overlayMotion ? hiddenProps : null)}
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
        overlayMotion
          ? {
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: expandedHeight,
              transform: [{ translateY: overlayMotion.sheet }],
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
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            columnGap: space['1'],
          }}
        >
          <AppText variant="headline" accessibilityRole="header" style={{ flexShrink: 1 }}>
            {props.title}
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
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
                <AppText variant={actionText} scaleRole="compact" tone="ink.600">
                  {t('sheet.lower')}
                </AppText>
                <Icon name="chevron-double-down" size={actionIconSize} tone="ink.600" />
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
                <AppText variant={actionText} scaleRole="compact" tone="ink.600">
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
                  size={actionIconSize}
                  tone="ink.600"
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
      <View style={CLIPPED_CONTENT}>
        <View style={CLIPPED_CONTENT}>
          {!scrollPeek ? peek : null}
          <View
            testID={props.testID ? `${props.testID}-body` : undefined}
            style={[
              CLIPPED_CONTENT,
              Platform.OS === 'web'
                ? bodyAvailable || webLowerable
                  ? WEB_NO_SELECT
                  : WEB_HIDDEN
                : null,
            ]}
            {...(!scrollPeek ? drag.body.panHandlers : null)}
            {...(!scrollAvailable ? HIDDEN : null)}
            {...(webLowerable && !bodyAvailable ? { inert: true } : null)}
            pointerEvents={scrollAvailable ? 'auto' : 'none'}
          >
            <ScrollView
              key={props.bodyKey}
              style={[{ flex: 1 }, webOverlay && WEB_SCROLL]}
              scrollEnabled={expanded || (scrollPeek && !lowered)}
              showsVerticalScrollIndicator={expanded || (scrollPeek && !lowered)}
              scrollEventThrottle={16}
              onScroll={(e) => {
                drag.scrolled(e.nativeEvent.contentOffset.y);
              }}
              onContentSizeChange={(_w, h) => setContentH(h)}
              contentContainerStyle={scrollPeek ? undefined : BODY_CONTENT}
            >
              {scrollPeek ? (
                <>
                  {peek}
                  <View style={[BODY_CONTENT, !bodyAvailable && { display: 'none' }]}>
                    {props.children}
                  </View>
                </>
              ) : (
                props.children
              )}
            </ScrollView>
          </View>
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
              overlayMotion && { transform: [{ translateY: overlayMotion.footer }] },
              lowered && overlayMotion && (webOverlay ? WEB_HIDDEN : { opacity: 0 }),
            ]}
          >
            {props.footer}
          </Animated.View>
        ) : null}
      </View>
    </Animated.View>
  );
  return overlayMotion ? (
    <Animated.View
      pointerEvents="box-none"
      {...hiddenProps}
      style={[webOverlay ? WEB_CLIP : NATIVE_CLIP, props.style, presentationStyle]}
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
