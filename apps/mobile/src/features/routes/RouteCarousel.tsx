import { colorAt, space } from '@modu/ui';
import { useMotionDuration } from '@modu/ui/native';
import { useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  View,
  type PanResponderInstance,
  type ViewStyle,
} from 'react-native';
import { guardClickAfterDrag } from '../../ui/web-drag-click.ts';

export const CAROUSEL_PEEK = 40;
const GAP = 12;
const SWIPE_DX = 40;
const SWIPE_VX = 0.3;
const EDGE_PULL = 0.3;
// Hide offscreen cards without letting tab focus scroll the viewport under the translated track.
const WEB_VIEWPORT = {
  overflow: 'clip',
  touchAction: 'pan-y pinch-zoom',
  userSelect: 'none',
} as unknown as ViewStyle;
const NATIVE_VIEWPORT: ViewStyle = { overflow: 'hidden' };

interface Drag {
  start: number | null;
  dx: number;
}

export function swipeTarget(from: number, count: number, dx: number, vx: number): number {
  if (dx < -SWIPE_DX || vx < -SWIPE_VX) return Math.min(count - 1, from + 1);
  if (dx > SWIPE_DX || vx > SWIPE_VX) return Math.max(0, from - 1);
  return from;
}

class Track {
  readonly x = new Animated.Value(0);
  readonly pan: PanResponderInstance;
  width = 0;
  count = 0;
  duration = 0;
  view = 0;
  private onIndex: (i: number) => void = () => undefined;
  private index = 0;
  private drag: Drag | null = null;
  readonly clickGuard = { dragged: false };

  constructor() {
    const horizontal = (dx: number, dy: number) =>
      this.count > 1 && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy);
    this.pan = PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) => horizontal(g.dx, g.dy),
      onMoveShouldSetPanResponder: (_e, g) => horizontal(g.dx, g.dy),
      onPanResponderGrant: () => {
        this.clickGuard.dragged = true;
        const drag: Drag = { start: null, dx: 0 };
        this.drag = drag;
        this.x.stopAnimation((value) => {
          if (this.drag !== drag) return;
          drag.start = value;
          this.moveDrag(drag);
        });
      },
      onPanResponderMove: (_e, g) => {
        if (!this.drag) return;
        this.drag.dx = g.dx;
        this.moveDrag(this.drag);
      },
      onPanResponderRelease: (_e, g) => {
        if (!this.drag) return;
        const from = this.view;
        const next = swipeTarget(from, this.count, g.dx, g.vx);
        this.settle(next);
        if (next !== from) this.onIndex(next);
      },
      onPanResponderTerminate: () => {
        if (this.drag) this.settle(this.view);
      },
      onPanResponderTerminationRequest: () => false,
    });
  }

  get cardWidth(): number {
    return Math.max(0, this.width - CAROUSEL_PEEK);
  }

  offset(i: number): number {
    const total = this.count * (this.cardWidth + GAP) - GAP;
    const max = Math.max(0, total - this.width);
    return -Math.min(i * (this.cardWidth + GAP), max);
  }

  sync(
    width: number,
    count: number,
    duration: number,
    index: number,
    onIndex: (i: number) => void,
  ) {
    const geometryChanged = width !== this.width || count !== this.count;
    const selectionChanged = index !== this.index;
    const motionDisabled = duration === 0 && this.duration !== 0;
    this.width = width;
    this.count = count;
    this.duration = duration;
    this.index = index;
    this.onIndex = onIndex;
    const selectedView = this.clamp(index);
    if (geometryChanged) {
      this.drag = null;
      this.view = selectedView;
      this.x.setValue(this.offset(this.view));
    } else if (selectionChanged && selectedView !== this.view) {
      this.settle(selectedView);
    } else if (motionDisabled && !this.drag) {
      this.x.setValue(this.offset(this.view));
    }
  }

  show(i: number) {
    const next = this.clamp(i);
    if (next !== this.view) this.settle(next);
  }

  private clamp(i: number): number {
    return Math.max(0, Math.min(this.count - 1, i));
  }

  private moveDrag(drag: Drag) {
    if (drag.start === null) return;
    const edge = (this.view === 0 && drag.dx > 0) || (this.view === this.count - 1 && drag.dx < 0);
    this.x.setValue(drag.start + drag.dx * (edge ? EDGE_PULL : 1));
  }

  private settle(index: number) {
    this.drag = null;
    this.view = index;
    const to = this.offset(this.view);
    if (this.duration === 0 || this.width === 0) {
      this.x.setValue(to);
      return;
    }
    Animated.timing(this.x, {
      toValue: to,
      duration: this.duration,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }
}

export function RouteCarousel(props: {
  count: number;
  index: number;
  onIndex: (i: number) => void;
  renderItem: (i: number, onFocus: () => void) => ReactNode;
  testID?: string;
}) {
  const [track] = useState(() => new Track());
  const [width, setWidth] = useState(0);
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const duration = useMotionDuration('base');
  const { count, index, onIndex } = props;
  useLayoutEffect(() => {
    track.sync(width, count, duration, index, onIndex);
  }, [track, width, count, duration, index, onIndex]);
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !viewport.current) return;
    return guardClickAfterDrag(viewport.current as unknown as HTMLElement, track.clickGuard);
  }, [track]);
  const cardWidth = Math.max(0, width - CAROUSEL_PEEK);
  return (
    <View testID={props.testID} style={{ gap: space['2'] }}>
      <View
        ref={viewport}
        onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
        style={Platform.OS === 'web' ? WEB_VIEWPORT : NATIVE_VIEWPORT}
        {...track.pan.panHandlers}
      >
        <Animated.View
          style={{ flexDirection: 'row', gap: GAP, transform: [{ translateX: track.x }] }}
        >
          {Array.from({ length: count }, (_, i) => (
            <View key={i} style={{ width: cardWidth || undefined }}>
              {props.renderItem(i, () => track.show(i))}
            </View>
          ))}
        </Animated.View>
      </View>
      {count > 1 ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}
        >
          {Array.from({ length: count }, (_, i) => (
            <View
              key={i}
              style={{
                width: i === index ? 18 : 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: colorAt(i === index ? 'brand.route' : 'line.control'),
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
