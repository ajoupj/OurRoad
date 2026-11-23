import { space } from '@modu/ui';
import { useEffect, useRef, type PointerEvent } from 'react';
import type { HorizontalStripProps } from './HorizontalStrip.tsx';

const DRAG_THRESHOLD = 6;

export function HorizontalStrip({
  testID,
  label,
  children,
  paddingHorizontal = 0,
  paddingVertical = 0,
}: HorizontalStripProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; startScroll: number; moved: boolean } | null>(
    null,
  );
  const suppressClick = useRef(false);

  useEffect(() => {
    const strip = scrollRef.current;
    if (!strip) return;
    const scrollWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const from = strip.scrollLeft;
      const units =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? strip.clientWidth
            : 1;
      strip.scrollLeft += event.deltaY * units;
      if (strip.scrollLeft !== from) event.preventDefault();
    };
    strip.addEventListener('wheel', scrollWheel, { passive: false });
    return () => strip.removeEventListener('wheel', scrollWheel);
  }, []);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    suppressClick.current = false;
    const strip = event.currentTarget;
    if (
      event.pointerType !== 'mouse' ||
      event.button !== 0 ||
      strip.scrollWidth <= strip.clientWidth
    )
      return;
    drag.current = {
      id: event.pointerId,
      startX: event.clientX,
      startScroll: strip.scrollLeft,
      moved: false,
    };
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const offset = state.startX - event.clientX;
    if (!state.moved) {
      if (Math.abs(offset) < DRAG_THRESHOLD) return;
      state.moved = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    event.currentTarget.scrollLeft = state.startScroll + offset;
  };

  return (
    <div
      ref={scrollRef}
      data-testid={testID}
      role="group"
      aria-label={label}
      tabIndex={0}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onLostPointerCapture={() => (drag.current = null)}
      onPointerLeave={() => {
        if (!drag.current?.moved) drag.current = null;
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current || event.detail === 0) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const strip = event.currentTarget;
        strip.scrollLeft += (event.key === 'ArrowLeft' ? -1 : 1) * (strip.clientWidth / 2);
      }}
      style={{
        flexShrink: 0,
        minWidth: 0,
        overflowX: 'auto',
        overflowY: 'hidden',
        scrollbarWidth: 'none',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          display: 'flex',
          width: 'max-content',
          gap: space['2'],
          paddingInline: paddingHorizontal,
          paddingBlock: paddingVertical,
        }}
      >
        {children}
      </div>
    </div>
  );
}
