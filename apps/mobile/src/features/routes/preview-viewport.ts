import { size, space } from '@modu/ui';

/** The route sheet and the camera share the space left below the measured trip header. */
export function routePreviewViewport(
  screenHeight: number,
  headerHeight: number,
  sheetHeight: number,
) {
  const availableHeight = Math.max(0, screenHeight - headerHeight);
  const visibleHeight = availableHeight - sheetHeight;
  return {
    collapsedLimit: Math.round(availableHeight / 2),
    padding:
      headerHeight > 0 && visibleHeight >= size['touch-min-android-dp'] + 2 * space['3']
        ? { top: headerHeight + space['3'], bottom: sheetHeight + space['3'] }
        : undefined,
  };
}
