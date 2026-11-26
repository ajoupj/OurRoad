import type {
  LatLng,
  LineStyle,
  MapDotKind,
  MapMarker,
  MapPadding,
  MapRouteLine,
  MapScene,
  MapStyle,
} from './scene.ts';

export interface KakaoLatLng {
  getLat(): number;
  getLng(): number;
}
export interface KakaoShape {
  setMap(map: KakaoMap | null): void;
}
interface KakaoPolyline extends KakaoShape {
  setPath?(path: KakaoLatLng[]): void;
}
interface KakaoOverlay extends KakaoShape {
  setPosition?(position: KakaoLatLng): void;
}
export interface KakaoBounds {
  extend(latlng: KakaoLatLng): void;
}
interface KakaoPoint {
  x: number;
  y: number;
}
interface KakaoProjection {
  containerPointFromCoords(latlng: KakaoLatLng): KakaoPoint;
  coordsFromContainerPoint(point: KakaoPoint): KakaoLatLng;
}

type KakaoEventHandler = (event?: { latLng?: KakaoLatLng }) => void;
export interface KakaoMap {
  setLevel(level: number, options?: { animate?: boolean }): void;
  getLevel(): number;
  setCenter(latlng: KakaoLatLng): void;
  setBounds(
    bounds: KakaoBounds,
    paddingTop?: number,
    paddingRight?: number,
    paddingBottom?: number,
    paddingLeft?: number,
  ): void;
  setCopyrightPosition(position: number, reversed?: boolean): void;
  relayout(): void;
  getCenter(): KakaoLatLng;
  getProjection?(): KakaoProjection;
  setDraggable?(draggable: boolean): void;
  setMapTypeId?(id: number): void;
}
export interface KakaoNamespace {
  maps: {
    load(callback: () => void): void;
    LatLng: new (lat: number, lng: number) => KakaoLatLng;
    Point?: new (x: number, y: number) => KakaoPoint;
    LatLngBounds: new () => KakaoBounds;
    Map: new (container: unknown, options: { center: KakaoLatLng; level: number }) => KakaoMap;
    Polyline: new (options: {
      map: KakaoMap;
      path: KakaoLatLng[];
      strokeWeight: number;
      strokeColor: string;
      strokeOpacity: number;
      strokeStyle: string;
      zIndex: number;
    }) => KakaoPolyline;
    Polygon: new (options: {
      map: KakaoMap;
      path: KakaoLatLng[][];
      strokeWeight: number;
      strokeColor: string;
      strokeOpacity: number;
      strokeStyle: string;
      fillColor: string;
      fillOpacity: number;
      zIndex: number;
    }) => KakaoShape;
    CustomOverlay: new (options: {
      map: KakaoMap;
      position: KakaoLatLng;
      content: unknown;
      xAnchor: number;
      yAnchor: number;
      zIndex: number;
      clickable: boolean;
    }) => KakaoOverlay;
    CopyrightPosition: { BOTTOMLEFT: number };
    MapTypeId?: { ROADMAP: number; HYBRID: number; SKYVIEW?: number };
    event: {
      addListener(target: unknown, type: string, handler: KakaoEventHandler): void;
      removeListener(target: unknown, type: string, handler: KakaoEventHandler): void;
    };
  };
}

interface MapClickEvent {
  stopPropagation?: () => void;
}

export interface MapElement {
  style: Record<string, string>;
  textContent: string | null;
  setAttribute(name: string, value: string): void;
  appendChild(child: MapElement): unknown;
  addEventListener?(type: string, handler: (event: MapClickEvent) => void): void;
  focus?(options?: { preventScroll?: boolean }): void;
}
export interface MapDocument {
  createElement(tag: string): MapElement;
  head: { appendChild(child: unknown): unknown };
  activeElement?: unknown;
  defaultView?: {
    requestAnimationFrame(callback: (time: number) => void): number;
    cancelAnimationFrame(frame: number): void;
    matchMedia?(query: string): { matches: boolean };
    performance?: { now(): number };
  } | null;
}
export interface MapScript extends MapElement {
  src: string;
  async: boolean;
  onload: (() => void) | null;
  onerror: (() => void) | null;
}
export interface MapWindow {
  document: MapDocument;
  kakao?: KakaoNamespace;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  moduKakaoSdk?: Promise<KakaoNamespace>;
}

export interface ModuMapOptions {
  center: LatLng;
  level: number;
  minLevel: number;
  maxLevel: number;
  style: MapStyle;
  keepScreenPositionOnResize?: boolean;
  onRoutePress?: (routeId: string) => void;
  onMarkerPress?: (markerId: string) => void;
  onMapPress?: (press: MapPress) => void;
  onDragStart?: () => void;
  onDragEnd?: (center: LatLng) => void;
}

export interface MapPress extends LatLng {
  metersPerPixel: number;
}

export interface ModuMapController {
  readonly map: KakaoMap;
  setScene(scene: MapScene): void;
  setTrackedMarker(marker: MapMarker | null): void;
  zoomIn(): number;
  zoomOut(): number;
  getLevel(): number;
  setCenter(center: LatLng, padding?: MapPadding): void;
  setFollowCamera(camera: MapFollowCamera): void;
  fitTo(points: LatLng[], padding?: MapPadding): void;
  clear(): void;
  destroy(): void;
  setSatellite(on: boolean): void;
  setHeading(heading: number | null): void;
}

export interface MapFollowCamera {
  center: LatLng;
  insetTop: number;
  insetBottom: number;
  recenterKey?: number;
  allowPan?: boolean;
  cameraHeading?: number;
}

export type MapCommand =
  | { type: 'zoomIn' }
  | { type: 'zoomOut' }
  | { type: 'setScene'; scene: MapScene }
  | { type: 'setTrackedMarker'; marker: MapMarker | null }
  | { type: 'setCenter'; center: LatLng; padding?: MapPadding }
  | { type: 'setFollowCamera'; camera: MapFollowCamera }
  | { type: 'fitTo'; points: LatLng[]; padding?: MapPadding }
  | { type: 'setSatellite'; on: boolean }
  | { type: 'setHeading'; heading: number | null };

export type MapFailure = 'NO_KEY' | 'SDK_LOAD_FAILED' | 'SDK_INVALID' | 'TIMEOUT' | 'MAP_ERROR';

export const KAKAO_SDK_URL = 'https://dapi.kakao.com/v2/maps/sdk.js';

export function kakaoSdkSrc(appKey: string): string {
  return KAKAO_SDK_URL + '?appkey=' + encodeURIComponent(appKey) + '&autoload=false';
}

export function loadKakaoSdk(win: MapWindow, appKey: string): Promise<KakaoNamespace> {
  if (appKey && win.moduKakaoSdk) return win.moduKakaoSdk;
  const pending = requestKakaoSdk(win, appKey);
  if (!appKey) return pending;
  win.moduKakaoSdk = pending;
  pending.catch(function () {
    if (win.moduKakaoSdk === pending) win.moduKakaoSdk = undefined;
  });
  return pending;
}

function requestKakaoSdk(win: MapWindow, appKey: string): Promise<KakaoNamespace> {
  return new Promise(function (resolve, reject) {
    if (!appKey) {
      reject(new Error('NO_KEY'));
      return;
    }
    function ready(): void {
      const kakao = win.kakao;
      if (!kakao || !kakao.maps || typeof kakao.maps.load !== 'function') {
        reject(new Error('SDK_INVALID'));
        return;
      }
      try {
        kakao.maps.load(function () {
          resolve(kakao);
        });
      } catch {
        reject(new Error('SDK_INVALID'));
      }
    }
    if (win.kakao && win.kakao.maps && typeof win.kakao.maps.load === 'function') {
      ready();
      return;
    }
    const script = win.document.createElement('script') as MapScript;
    script.src = kakaoSdkSrc(appKey);
    script.async = true;
    script.onload = ready;
    script.onerror = function () {
      reject(new Error('SDK_LOAD_FAILED'));
    };
    win.document.head.appendChild(script);
  });
}

function toLatLng(kakao: KakaoNamespace, p: LatLng): KakaoLatLng {
  return new kakao.maps.LatLng(p.lat, p.lng);
}

function middle(path: LatLng[]): LatLng {
  return path[Math.floor((path.length - 1) / 2)] as LatLng;
}

function samePosition(a: LatLng, b: LatLng): boolean {
  return a.lat === b.lat && a.lng === b.lng;
}

function samePath(a: LatLng[], b: LatLng[]): boolean {
  return a === b || (a.length === b.length && a.every((p, i) => samePosition(p, b[i]!)));
}

function drawLine(
  kakao: KakaoNamespace,
  map: KakaoMap,
  path: LatLng[],
  style: LineStyle,
  zIndex: number,
  profileColor?: string,
): KakaoPolyline[] {
  const points = path.map(function (p) {
    return toLatLng(kakao, p);
  });
  const lines: KakaoPolyline[] = [];
  if (style.casingWeight > 0) {
    lines.push(
      new kakao.maps.Polyline({
        map: map,
        path: points,
        strokeWeight: style.casingWeight,
        strokeColor:
          style.casingColor === style.color
            ? (profileColor ?? style.casingColor)
            : style.casingColor,
        strokeOpacity: 1,
        strokeStyle: 'solid',
        zIndex: zIndex,
      }),
    );
  }
  const line = new kakao.maps.Polyline({
    map: map,
    path: points,
    strokeWeight: style.weight,
    strokeColor: profileColor ?? style.color,
    strokeOpacity: 1,
    strokeStyle: style.dash,
    zIndex: zIndex + 1,
  });
  lines.push(line);
  return lines;
}

function labelChip(
  doc: MapDocument,
  style: MapStyle,
  text: string,
  tone: 'plain' | 'accent' | 'danger' | 'bus' | 'muted',
  interactive = false,
): MapElement {
  const box = doc.createElement(interactive ? 'button' : 'div');
  const s = style.label;
  box.setAttribute('data-modu-label', tone);
  box.style.display = 'inline-flex';
  box.style.alignItems = 'center';
  box.style.gap = '6px';
  box.style.padding = '4px 10px';
  box.style.borderRadius = '999px';
  box.style.fontFamily = s.fontFamily;
  box.style.fontSize = s.fontSize + 'px';
  box.style.fontWeight = '600';
  box.style.lineHeight = '1.3';
  box.style.whiteSpace = 'nowrap';
  box.style.background = tone === 'accent' ? s.accent : tone === 'bus' ? s.ink : s.surface;
  box.style.color = tone === 'accent' || tone === 'bus' ? s.accentInk : s.ink;
  box.style.border =
    '2px solid ' +
    (tone === 'danger'
      ? s.danger
      : tone === 'accent'
        ? s.accent
        : tone === 'bus'
          ? s.surface
          : s.border);
  if (interactive) {
    box.setAttribute('type', 'button');
    box.style.minHeight = '44px';
    box.style.cursor = 'pointer';
  }
  if (tone === 'muted') {
    box.style.borderStyle = 'dashed';
    box.style.opacity = '0.8';
  }
  if (tone === 'danger') {
    const sign = doc.createElement('span');
    sign.setAttribute('aria-hidden', 'true');
    sign.style.display = 'inline-block';
    sign.style.position = 'relative';
    sign.style.width = '22px';
    sign.style.height = '22px';
    sign.style.borderRadius = '50%';
    sign.style.background = s.danger;
    const bar = doc.createElement('span');
    bar.style.position = 'absolute';
    bar.style.left = '5px';
    bar.style.right = '5px';
    bar.style.top = '9px';
    bar.style.height = '4px';
    bar.style.background = s.surface;
    sign.appendChild(bar);
    box.appendChild(sign);
  }
  const textEl = doc.createElement('span');
  textEl.textContent = text;
  box.appendChild(textEl);
  return box;
}

function busColor(marker: MapMarker): string | undefined {
  const color = marker.liveBus?.color;
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined;
}

function busNumber(marker: MapMarker): string {
  return marker.liveBus?.routeNumber?.trim() || marker.label;
}

function busVisualTransform(level: number): string {
  // Keep these zoom bands aligned with the Android map's label styles.
  return 'scale(' + (level <= 2 ? 1.125 : level <= 4 ? 1 : level <= 6 ? 0.81 : 0.66) + ')';
}

interface LiveBusVisual {
  control: MapElement;
  silhouette: MapElement;
  body: MapElement;
}

function updateBusStatus(visual: LiveBusVisual, marker: MapMarker): void {
  const estimated = marker.liveBus?.estimated === true;
  visual.control.setAttribute('aria-label', marker.label);
  visual.control.setAttribute('data-modu-live-bus-estimated', String(estimated));
  visual.silhouette.style.opacity = estimated ? '0.78' : '1';
  visual.body.style.borderStyle = estimated ? 'dashed' : 'solid';
}

function liveBusMarker(
  doc: MapDocument,
  style: MapStyle,
  marker: MapMarker,
  interactive: boolean,
): LiveBusVisual {
  const { ink, surface } = style.label;
  const control = doc.createElement(interactive ? 'button' : 'div');
  control.setAttribute('data-modu-live-bus', 'true');
  control.style.display = 'inline-grid';
  control.style.placeItems = 'center';
  if (interactive) {
    control.setAttribute('type', 'button');
    control.style.minWidth = '44px';
    control.style.minHeight = '44px';
    control.style.padding = '0';
    control.style.border = '0';
    control.style.background = 'transparent';
    control.style.cursor = 'pointer';
  } else {
    control.setAttribute('role', 'img');
  }

  const number = busNumber(marker);
  const bus = doc.createElement('span');
  bus.setAttribute('data-modu-bus-shape', 'side');
  bus.setAttribute('aria-hidden', 'true');
  bus.style.position = 'relative';
  bus.style.inlineSize = Math.max(34, number.length * 7 + 6) + 'px';
  bus.style.blockSize = '22px';

  const body = doc.createElement('span');
  body.setAttribute('data-modu-bus-body', '');
  body.style.position = 'absolute';
  body.style.inset = '0 0 3px';
  body.style.boxSizing = 'border-box';
  body.style.border = '1px solid ' + ink;
  body.style.borderRadius = '4px 7px 3px 3px';
  body.style.background = busColor(marker) ?? ink;
  body.style.boxShadow = '0 0 0 1px ' + surface;
  bus.appendChild(body);

  const glass = doc.createElement('span');
  glass.setAttribute('data-modu-bus-windows', '');
  glass.style.position = 'absolute';
  glass.style.inset = '2px 3px auto';
  glass.style.height = '4px';
  glass.style.border = '1px solid ' + ink;
  glass.style.borderRadius = '1px 4px 1px 1px';
  glass.style.background =
    'repeating-linear-gradient(90deg, ' + surface + ' 0 6px, ' + ink + ' 6px 8px)';
  bus.appendChild(glass);

  const route = doc.createElement('span');
  route.setAttribute('data-modu-bus-number', '');
  route.textContent = number;
  route.style.position = 'absolute';
  route.style.left = '50%';
  route.style.top = '8px';
  route.style.transform = 'translateX(-50%)';
  route.style.borderRadius = '2px';
  route.style.padding = '0 2px';
  route.style.background = surface;
  route.style.color = ink;
  route.style.fontFamily = style.label.fontFamily;
  route.style.fontSize = '10px';
  route.style.fontWeight = '700';
  route.style.lineHeight = '10px';
  route.style.whiteSpace = 'nowrap';
  bus.appendChild(route);

  for (const side of ['left', 'right'] as const) {
    const wheel = doc.createElement('span');
    wheel.setAttribute('data-modu-bus-wheel', '');
    wheel.style.position = 'absolute';
    wheel.style[side] = '5px';
    wheel.style.bottom = '0';
    wheel.style.width = '5px';
    wheel.style.height = '5px';
    wheel.style.border = '1px solid ' + surface;
    wheel.style.borderRadius = '50%';
    wheel.style.background = ink;
    bus.appendChild(wheel);
  }
  control.appendChild(bus);
  const visual = { control, silhouette: bus, body };
  updateBusStatus(visual, marker);
  return visual;
}

function searchDot(doc: MapDocument, style: MapStyle, label: string): MapElement {
  const button = doc.createElement('button');
  button.setAttribute('type', 'button');
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
  button.style.cursor = 'pointer';
  button.style.display = 'grid';
  button.style.placeItems = 'center';
  button.style.width = '44px';
  button.style.height = '44px';
  button.style.border = '0';
  button.style.borderRadius = '50%';
  button.style.padding = '0';
  button.style.background = 'transparent';
  const dot = doc.createElement('span');
  dot.setAttribute('aria-hidden', 'true');
  dot.style.width = '14px';
  dot.style.height = '14px';
  dot.style.boxSizing = 'border-box';
  dot.style.borderRadius = '50%';
  dot.style.background = style.dot.facility;
  dot.style.border = '2px solid ' + style.label.surface;
  dot.style.boxShadow = '0 1px 3px rgba(25,31,40,0.35)';
  button.appendChild(dot);
  return button;
}

function hazardRects(kind: string): number[][] {
  if (kind === 'STAIRS')
    return [
      [0, 11, 16, 5],
      [5.5, 5.5, 10.5, 5.5],
      [11, 0, 5, 5.5],
    ];
  if (kind === 'KERB')
    return [
      [0, 11, 8, 5],
      [8, 4, 8, 12],
    ];
  if (kind === 'NARROW')
    return [
      [1.5, 0, 3.5, 16],
      [11, 0, 3.5, 16],
    ];
  if (kind === 'DISCONTINUITY')
    return [
      [0, 6, 6, 4],
      [10, 6, 6, 4],
    ];
  if (kind === 'CONSTRUCTION') return [[1, 13, 14, 3]];
  if (kind === 'STEEP_SLOPE') return [];
  return [[1, 6, 14, 4]];
}

function routeGlyph(
  doc: MapDocument,
  style: MapStyle,
  kind: 'GREEN' | 'SHADE' | 'STAIRS',
  ink: string,
  size: number,
): MapElement | undefined {
  const paths = style.routeFeatureGlyphs;
  if (!paths) return undefined;
  const isShade = kind === 'SHADE';
  const ground = isShade ? '<path d="' + paths.shadeGround + '" fill="' + ink + '"/>' : '';
  const symbol = kind === 'STAIRS' ? paths.stairs : paths.tree;
  const transform = isShade ? ' transform="translate(0,-2)"' : '';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    ground +
    '<path d="' +
    symbol +
    '"' +
    transform +
    ' fill="none" stroke="' +
    ink +
    '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const image = doc.createElement('img');
  image.setAttribute('src', 'data:image/svg+xml,' + encodeURIComponent(svg));
  image.setAttribute('alt', '');
  image.style.width = size + 'px';
  image.style.height = size + 'px';
  image.style.pointerEvents = 'none';
  return image;
}

function featurePin(
  doc: MapDocument,
  style: MapStyle,
  kind: 'GREEN' | 'SHADE',
  label: string,
): MapElement {
  const badge = doc.createElement('span');
  badge.setAttribute('data-modu-route-feature', kind);
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', label);
  badge.setAttribute('title', label);
  badge.style.display = 'grid';
  badge.style.placeItems = 'center';
  badge.style.width = '26px';
  badge.style.height = '26px';
  badge.style.boxSizing = 'border-box';
  badge.style.background = style.routeConditions[kind].color;
  badge.style.border = '2px solid ' + style.label.surface;
  badge.style.borderRadius = '50%';
  const glyph = routeGlyph(doc, style, kind, style.label.surface, 20);
  if (glyph) badge.appendChild(glyph);
  return badge;
}

function hazardPin(
  doc: MapDocument,
  style: MapStyle,
  kind: string,
  onRoute: boolean,
  label: string,
): MapElement {
  const size = onRoute ? style.hazard.onRoute : style.hazard.nearby;
  const fg = onRoute ? style.label.surface : style.label.danger;
  const el = doc.createElement('div');
  el.setAttribute('data-modu-hazard', kind);
  el.setAttribute('data-modu-hazard-place', onRoute ? 'route' : 'nearby');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('title', label);
  el.style.position = 'relative';
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.boxSizing = 'border-box';
  el.style.borderRadius = '50%';
  el.style.background = onRoute ? style.label.danger : style.label.surface;
  el.style.border = '2px solid ' + (onRoute ? style.label.surface : style.label.danger);
  el.style.boxShadow = '0 1px 3px rgba(25,31,40,0.35)';
  if (kind === 'STAIRS') {
    const stairs = routeGlyph(doc, style, 'STAIRS', fg, Math.round(size * 0.77));
    if (stairs) {
      el.style.display = 'grid';
      el.style.placeItems = 'center';
      el.appendChild(stairs);
      return el;
    }
  }
  const g = Math.round(size * 0.55);
  const k = g / 16;
  const box = doc.createElement('span');
  box.style.position = 'absolute';
  box.style.left = (size - 4 - g) / 2 + 'px';
  box.style.top = (size - 4 - g) / 2 + 'px';
  box.style.width = g + 'px';
  box.style.height = g + 'px';
  hazardRects(kind).forEach(function (r) {
    const part = doc.createElement('span');
    part.style.position = 'absolute';
    part.style.left = (r[0] as number) * k + 'px';
    part.style.top = (r[1] as number) * k + 'px';
    part.style.width = (r[2] as number) * k + 'px';
    part.style.height = (r[3] as number) * k + 'px';
    part.style.background = fg;
    part.style.borderRadius = '1px';
    box.appendChild(part);
  });
  if (kind === 'STEEP_SLOPE' || kind === 'CONSTRUCTION') {
    const tri = doc.createElement('span');
    tri.style.position = 'absolute';
    tri.style.width = '0';
    tri.style.height = '0';
    if (kind === 'STEEP_SLOPE') {
      tri.style.left = '0';
      tri.style.top = 3 * k + 'px';
      tri.style.borderLeft = 16 * k + 'px solid transparent';
      tri.style.borderBottom = 13 * k + 'px solid ' + fg;
    } else {
      tri.style.left = 2.5 * k + 'px';
      tri.style.top = '0';
      tri.style.borderLeft = 5.5 * k + 'px solid transparent';
      tri.style.borderRight = 5.5 * k + 'px solid transparent';
      tri.style.borderBottom = 12 * k + 'px solid ' + fg;
    }
    box.appendChild(tri);
  }
  el.appendChild(box);
  return el;
}

export interface HazardSpot {
  position: LatLng;
  kind: string;
  onRoute: boolean;
  label: string;
}

function nearM(a: LatLng, b: LatLng): number {
  const dy = (b.lat - a.lat) * 110574;
  const dx = (b.lng - a.lng) * 111320 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.sqrt(dx * dx + dy * dy);
}

export function metersPerPixel(level: number): number {
  return Math.pow(2, level - 3);
}

export function hazardMergeM(level: number, hazard: MapStyle['hazard']): number {
  return Math.max(hazard.mergeM, (hazard.onRoute + 4) * metersPerPixel(level));
}

export function hazardSpots(blocked: MapScene['blocked']): HazardSpot[] {
  const spots: HazardSpot[] = blocked
    .filter(function (b) {
      return b.path.length > 0;
    })
    .map(function (b) {
      return {
        position: middle(b.path),
        kind: b.kind || 'IMPASSABLE',
        onRoute: b.onRoute === true,
        label: b.label,
      };
    });
  return spots.sort(function (a, b) {
    return Number(b.onRoute) - Number(a.onRoute);
  });
}

export function mergeHazards(spots: readonly HazardSpot[], mergeM: number): HazardSpot[] {
  const kept: HazardSpot[] = [];
  spots.forEach(function (s) {
    const near = kept.some(function (o) {
      return nearM(o.position, s.position) <= mergeM;
    });
    if (!near) kept.push(s);
  });
  return kept;
}

function dotEl(doc: MapDocument, style: MapStyle, kind: MapDotKind): MapElement {
  const d = style.dot;
  const el = doc.createElement('div');
  el.setAttribute('data-modu-dot', kind);
  el.setAttribute('aria-hidden', 'true');
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.boxSizing = 'border-box';
  el.style.border = '2px solid ' + d.ring;
  el.style.boxShadow = '0 1px 3px rgba(25,31,40,0.35)';
  el.style.color = d.glyph;
  el.style.fontFamily = style.label.fontFamily;
  el.style.fontSize = '12px';
  el.style.fontWeight = '800';
  el.style.lineHeight = '1';
  if (kind === 'REPORT' || kind === 'REPORT_REVIEW') {
    el.style.width = '20px';
    el.style.height = '20px';
    el.style.borderRadius = '50%';
    el.style.background = kind === 'REPORT' ? d.report : d.review;
    el.textContent = kind === 'REPORT' ? '!' : '?';
  } else if (kind === 'FACILITY') {
    el.style.width = '18px';
    el.style.height = '18px';
    el.style.borderRadius = '5px';
    el.style.background = d.facility;
    el.textContent = '+';
  } else {
    el.style.width = '13px';
    el.style.height = '13px';
    el.style.transform = 'rotate(45deg)';
    el.style.background = d.busStop;
  }
  return el;
}

const PULSE_STYLE_ID = 'modu-pulse-style';
let pulseStyled = false;
function ensurePulseStyle(doc: MapDocument): void {
  if (pulseStyled) return;
  pulseStyled = true;
  const st = doc.createElement('style');
  st.setAttribute('id', PULSE_STYLE_ID);
  st.textContent =
    '@keyframes modu-pulse{0%{transform:scale(1);opacity:.55}100%{transform:scale(3.4);opacity:0}}' +
    '[data-modu-pulse]{animation:modu-pulse 1.6s ease-out 3}' +
    '@media (prefers-reduced-motion: reduce){[data-modu-pulse]{animation:none;opacity:0}' +
    '[data-modu-heading]{transition:none!important}}';
  doc.head.appendChild(st);
}

function starPin(doc: MapDocument, style: MapStyle, label: string): MapElement {
  const el = doc.createElement('div');
  el.setAttribute('data-modu-star', 'true');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('title', label);
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.width = '24px';
  el.style.height = '24px';
  el.style.borderRadius = '50%';
  el.style.boxSizing = 'border-box';
  el.style.background = style.favorite.star;
  el.style.border = '2px solid ' + style.favorite.starInk;
  el.style.boxShadow = '0 1px 4px rgba(0,0,0,0.35)';
  el.style.color = style.favorite.starInk;
  el.style.fontSize = '13px';
  el.style.lineHeight = '1';
  el.textContent = '\u2605';
  return el;
}

function headingBeam(doc: MapDocument, style: MapStyle): MapElement {
  const size = style.me.beamSize;
  const el = doc.createElement('div');
  el.setAttribute('data-modu-heading', 'true');
  el.setAttribute('aria-hidden', 'true');
  el.style.position = 'absolute';
  el.style.left = (14 - size) / 2 + 'px';
  el.style.top = (14 - size) / 2 + 'px';
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.background =
    'radial-gradient(circle closest-side, ' +
    style.me.beam +
    ' 0%, ' +
    style.me.beam +
    ' 25%, ' +
    style.me.beamFade +
    ' 100%)';
  el.style.clipPath = 'polygon(50% 50%, 15% 0%, 85% 0%)';
  el.style.webkitClipPath = 'polygon(50% 50%, 15% 0%, 85% 0%)';
  el.style.transformOrigin = '50% 50%';
  el.style.transition = 'transform 150ms linear';
  el.style.pointerEvents = 'none';
  el.style.display = 'none';
  return el;
}

function meDot(doc: MapDocument, style: MapStyle, beam?: MapElement): MapElement {
  ensurePulseStyle(doc);
  const wrap = doc.createElement('div');
  wrap.setAttribute('data-modu-me', 'true');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.position = 'relative';
  wrap.style.width = '14px';
  wrap.style.height = '14px';
  const pulse = doc.createElement('div');
  pulse.setAttribute('data-modu-pulse', 'true');
  pulse.style.position = 'absolute';
  pulse.style.left = '0';
  pulse.style.top = '0';
  pulse.style.width = '14px';
  pulse.style.height = '14px';
  pulse.style.borderRadius = '50%';
  pulse.style.background = style.me.halo;
  pulse.style.opacity = '0';
  const dot = doc.createElement('div');
  dot.style.position = 'absolute';
  dot.style.left = '0';
  dot.style.top = '0';
  dot.style.width = '14px';
  dot.style.height = '14px';
  dot.style.boxSizing = 'border-box';
  dot.style.borderRadius = '50%';
  dot.style.background = style.me.fill;
  dot.style.border = '2.5px solid ' + style.me.ring;
  dot.style.boxShadow = '0 1px 3px rgba(25,31,40,0.35)';
  if (beam) wrap.appendChild(beam);
  wrap.appendChild(pulse);
  wrap.appendChild(dot);
  return wrap;
}

function overlay(
  kakao: KakaoNamespace,
  map: KakaoMap,
  position: LatLng,
  content: MapElement,
  zIndex: number,
  yAnchor?: number,
  clickable?: boolean,
): KakaoOverlay {
  return new kakao.maps.CustomOverlay({
    map: map,
    position: toLatLng(kakao, position),
    content: content,
    xAnchor: 0.5,
    yAnchor: yAnchor === undefined ? 1.2 : yAnchor,
    zIndex: zIndex,
    clickable: clickable === true,
  });
}

function pointAlong(path: LatLng[], fraction: number): LatLng {
  return path[Math.round((path.length - 1) * Math.max(0, Math.min(1, fraction)))] as LatLng;
}

const OTHER_LABEL_AT = [0.3, 0.7, 0.4, 0.6];

interface RoutePath {
  id: string;
  path: LatLng[];
  style: LineStyle;
  profileColor?: string;
  zIndex: number;
  label?: { route: MapRouteLine; at: LatLng; tone: 'accent' | 'plain'; zIndex: number };
}

function routeColor(
  style: MapStyle,
  route: Pick<MapRouteLine, 'candidateRank' | 'profile'>,
): string | undefined {
  const candidate =
    route.candidateRank === undefined
      ? undefined
      : style.routeCandidateColors?.[route.candidateRank - 1];
  return candidate ?? (route.profile && style.routeProfileColors?.[route.profile]);
}

interface RenderedPath {
  input: RoutePath;
  lines: KakaoPolyline[];
  label?: KakaoOverlay;
}

interface RenderedMarker {
  input: MapMarker;
  shape: KakaoOverlay;
  beam?: MapElement;
  button?: MapElement;
  liveBus?: LiveBusVisual;
  shownPosition?: LatLng;
}

interface MarkerMove {
  from: LatLng;
  destination: LatLng;
  estimated: boolean;
  started?: number;
}

const STATIC_LAYERS = ['areas', 'envLines', 'segments', 'hot', 'blocked', 'dots'] as const;
const ROUTE_CONDITION_Z_INDEX = { GREEN: 5, SHADE: 6, CROSSING: 8 } as const;
const ROUTE_CAUTION_Z_INDEX = 10;
const BUS_MOVE_MS = 700;
// Match the vehicle prediction interval so the marker keeps moving between estimates.
const ESTIMATED_BUS_MOVE_MS = 1_000;

export function createModuMap(
  kakao: KakaoNamespace,
  doc: MapDocument,
  container: unknown,
  options: ModuMapOptions,
): ModuMapController {
  const map = new kakao.maps.Map(container, {
    center: toLatLng(kakao, options.center),
    level: options.level,
  });
  map.setCopyrightPosition(kakao.maps.CopyrightPosition.BOTTOMLEFT, false);
  let followCamera: MapFollowCamera | null = null;
  let suspendedFollow: { recenterKey: number | undefined } | null = null;
  let paddedCenter: { center: LatLng; padding: MapPadding } | null = null;
  let destroyed = false;
  const view = doc.defaultView;
  const reducedMotion = view?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const markerMoves = new Map<RenderedMarker, MarkerMove>();
  let markerMoveFrame: number | undefined;

  function centerOn(target: KakaoLatLng): void {
    const current = map.getCenter();
    if (current.getLat() !== target.getLat() || current.getLng() !== target.getLng()) {
      map.setCenter(target);
    }
  }

  type ResizeObserverHandle = { observe(target: unknown): void; disconnect(): void };
  let resizeObserver: ResizeObserverHandle | undefined;
  const Observer = (
    globalThis as { ResizeObserver?: new (callback: () => void) => ResizeObserverHandle }
  ).ResizeObserver;
  if (Observer && container) {
    const viewport = container as { clientWidth: number; clientHeight: number };
    let previousWidth = viewport.clientWidth;
    let previousHeight = viewport.clientHeight;
    resizeObserver = new Observer(function () {
      if (destroyed) return;
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      if (width === previousWidth && height === previousHeight) return;
      const offsetX = (width - previousWidth) / 2;
      const offsetY = (height - previousHeight) / 2;
      const keepPosition =
        options.keepScreenPositionOnResize && previousWidth > 0 && previousHeight > 0;
      previousWidth = width;
      previousHeight = height;
      if (width <= 0 || height <= 0) return;
      const c = map.getCenter();
      map.relayout();
      if (followCamera) {
        applyFollowCenter(followCamera);
        return;
      }
      if (paddedCenter) {
        applyPaddedCenter(paddedCenter.center, paddedCenter.padding);
        return;
      }
      const Point = kakao.maps.Point;
      const projection = keepPosition && Point ? map.getProjection?.() : undefined;
      if (projection && Point) {
        const point = projection.containerPointFromCoords(c);
        // Move the new center by the change in viewport midpoint to keep c at its old pixel.
        centerOn(
          projection.coordsFromContainerPoint(new Point(point.x + offsetX, point.y + offsetY)),
        );
      } else {
        centerOn(c);
      }
    });
    resizeObserver.observe(container);
  }
  const style = options.style;
  let previousScene: MapScene | null = null;
  let geometry: KakaoShape[] = [];
  let paths: RenderedPath[] = [];
  let markers: RenderedMarker[] = [];
  let busTransform = busVisualTransform(map.getLevel());
  let hazards: HazardSpot[] = [];
  let hazardShapes: KakaoShape[] = [];
  let heading: number | null = null;
  let trackedMarker: { shape: KakaoOverlay; beam: MapElement } | null = null;

  function showHeading(beam: MapElement): void {
    if (heading === null) {
      beam.style.display = 'none';
      return;
    }
    beam.style.display = 'block';
    beam.style.transform = 'rotate(' + Math.round(heading * 10) / 10 + 'deg)';
  }

  function setHeading(next: number | null): void {
    if (next === null || typeof next !== 'number' || !isFinite(next)) {
      heading = null;
    } else {
      const want = ((next % 360) + 360) % 360;
      if (heading === null) {
        heading = want;
      } else {
        const now = ((heading % 360) + 360) % 360;
        let delta = want - now;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        heading += delta;
      }
    }
    markers.forEach(function (marker) {
      if (marker.beam) showHeading(marker.beam);
    });
    if (trackedMarker) showHeading(trackedMarker.beam);
  }

  function clearHazards(): void {
    hazardShapes.forEach(function (shape) {
      shape.setMap(null);
    });
    hazardShapes = [];
  }

  function drawHazards(): void {
    clearHazards();
    if (hazards.length === 0) return;
    mergeHazards(hazards, hazardMergeM(map.getLevel(), style.hazard)).forEach(function (h) {
      hazardShapes.push(
        overlay(
          kakao,
          map,
          h.position,
          hazardPin(doc, style, h.kind, h.onRoute, h.label),
          h.onRoute ? 8 : 5,
          0.5,
        ),
      );
    });
  }
  function handleZoomChange(): void {
    drawHazards();
    const next = busVisualTransform(map.getLevel());
    if (next === busTransform) return;
    busTransform = next;
    for (const marker of markers) {
      if (marker.liveBus) marker.liveBus.silhouette.style.transform = next;
    }
  }
  kakao.maps.event.addListener(map, 'zoom_changed', handleZoomChange);

  const { onMapPress, onDragStart, onDragEnd } = options;
  const reportDragProgress = onDragStart !== undefined && onDragEnd !== undefined;
  let lastDragSignal: number | null = null;
  const reportMapPress: KakaoEventHandler = (event) => {
    const at = event?.latLng;
    const projection = map.getProjection?.();
    const Point = kakao.maps.Point;
    if (!at || !projection || !Point) return;
    const lat = at.getLat();
    const lng = at.getLng();
    const point = projection.containerPointFromCoords(at);
    const samplePixels = 32;
    const sample = projection.coordsFromContainerPoint(new Point(point.x + samplePixels, point.y));
    const metersPerDegree = (Math.PI * 6_371_008.8) / 180;
    const metersPerPixel =
      (Math.hypot(
        sample.getLat() - lat,
        (sample.getLng() - lng) * Math.cos((lat * Math.PI) / 180),
      ) *
        metersPerDegree) /
      samplePixels;
    if (Number.isFinite(metersPerPixel) && metersPerPixel > 0)
      onMapPress?.({ lat, lng, metersPerPixel });
  };
  function reportDragEnd(): void {
    lastDragSignal = null;
    const center = map.getCenter();
    onDragEnd?.({ lat: center.getLat(), lng: center.getLng() });
  }
  const handleDragStart = () => {
    paddedCenter = null;
    if (reportDragProgress) lastDragSignal = Date.now();
    if (followCamera?.allowPan) {
      suspendedFollow = { recenterKey: followCamera.recenterKey };
      endFollow();
    }
    onDragStart?.();
  };
  const handleDrag = () => {
    if (lastDragSignal === null) return;
    const now = Date.now();
    if (now - lastDragSignal < 500) return;
    lastDragSignal = now;
    onDragStart?.();
  };
  kakao.maps.event.addListener(map, 'dragstart', handleDragStart);
  if (reportDragProgress) kakao.maps.event.addListener(map, 'drag', handleDrag);
  if (onDragEnd) kakao.maps.event.addListener(map, 'dragend', reportDragEnd);
  if (onMapPress) kakao.maps.event.addListener(map, 'click', reportMapPress);

  function clearGeometry(): void {
    geometry.forEach(function (shape) {
      shape.setMap(null);
    });
    geometry = [];
    paths = [];
    hazards = [];
    clearHazards();
  }

  function clearMarkers(): void {
    markers.forEach(removeMarker);
    markers = [];
  }

  function removeMarker(marker: RenderedMarker): void {
    markerMoves.delete(marker);
    if (!markerMoves.size && markerMoveFrame !== undefined) {
      view?.cancelAnimationFrame(markerMoveFrame);
      markerMoveFrame = undefined;
    }
    marker.shape.setMap(null);
  }

  function stepMarkerMoves(time: number): void {
    markerMoveFrame = undefined;
    for (const [marker, move] of markerMoves) {
      move.started ??= time;
      const duration = move.estimated ? ESTIMATED_BUS_MOVE_MS : BUS_MOVE_MS;
      const fraction = reducedMotion?.matches
        ? 1
        : Math.max(0, Math.min(1, (time - move.started) / duration));
      const progress = move.estimated ? fraction : 1 - (1 - fraction) ** 3;
      const { from, destination } = move;
      const position =
        fraction === 1
          ? destination
          : {
              lat: from.lat + (destination.lat - from.lat) * progress,
              lng: from.lng + (destination.lng - from.lng) * progress,
            };
      marker.shownPosition = position;
      marker.shape.setPosition?.(toLatLng(kakao, position));
      if (fraction === 1) markerMoves.delete(marker);
    }
    if (markerMoves.size) markerMoveFrame = view?.requestAnimationFrame(stepMarkerMoves);
  }

  function moveMarker(marker: RenderedMarker, destination: LatLng, estimated: boolean): void {
    if (!marker.input.liveBus || marker.input.kind !== 'BUS') {
      marker.shape.setPosition?.(toLatLng(kakao, destination));
      return;
    }
    if (!view || reducedMotion?.matches) {
      markerMoves.delete(marker);
      marker.shape.setPosition?.(toLatLng(kakao, destination));
      marker.shownPosition = destination;
      return;
    }

    markerMoves.set(marker, {
      from: marker.shownPosition ?? marker.input.position,
      destination,
      estimated,
      started: view.performance?.now(),
    });
    if (markerMoveFrame === undefined)
      markerMoveFrame = view.requestAnimationFrame(stepMarkerMoves);
  }

  function meOverlay(position: LatLng): { shape: KakaoOverlay; beam: MapElement } {
    const beam = headingBeam(doc, options.style);
    showHeading(beam);
    const dot = meDot(doc, options.style, beam);
    return { shape: overlay(kakao, map, position, dot, 11, 0.5), beam };
  }

  function setTrackedMarker(marker: MapMarker | null): void {
    if (marker?.kind === 'ME' && trackedMarker?.shape.setPosition) {
      trackedMarker.shape.setPosition(toLatLng(kakao, marker.position));
      return;
    }
    trackedMarker?.shape.setMap(null);
    trackedMarker = marker?.kind === 'ME' ? meOverlay(marker.position) : null;
  }

  function clear(): void {
    clearGeometry();
    clearMarkers();
    setTrackedMarker(null);
    previousScene = null;
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    resizeObserver?.disconnect();
    kakao.maps.event.removeListener(map, 'zoom_changed', handleZoomChange);
    kakao.maps.event.removeListener(map, 'dragstart', handleDragStart);
    if (reportDragProgress) kakao.maps.event.removeListener(map, 'drag', handleDrag);
    if (onDragEnd) kakao.maps.event.removeListener(map, 'dragend', reportDragEnd);
    if (onMapPress) kakao.maps.event.removeListener(map, 'click', reportMapPress);
    clear();
  }

  function routeLabel(label: NonNullable<RoutePath['label']>, profileColor?: string): KakaoOverlay {
    const { route, at, tone, zIndex } = label;
    const el = labelChip(doc, style, route.label as string, tone);
    if (profileColor) {
      el.style.borderColor = profileColor;
      if (tone === 'accent') el.style.background = profileColor;
      else el.style.color = profileColor;
    }
    const press = options.onRoutePress;
    if (press && el.addEventListener) {
      el.style.cursor = 'pointer';
      el.setAttribute('data-modu-route', route.id);
      el.addEventListener('click', function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        press(route.id);
      });
    }
    return overlay(kakao, map, at, el, zIndex, undefined, press !== undefined);
  }

  function routePaths(scene: MapScene): RoutePath[] {
    const next: RoutePath[] = [];
    let alternativeIndex = 0;
    scene.routes.forEach(function (route) {
      if (route.selected || route.path.length < 2) return;
      next.push({
        id: route.id,
        path: route.path,
        style: style.alternative,
        profileColor: routeColor(style, route),
        zIndex: 1,
        label: route.label
          ? {
              route: route,
              at:
                route.labelAt ??
                pointAlong(route.path, OTHER_LABEL_AT[alternativeIndex % OTHER_LABEL_AT.length]!),
              tone: 'plain',
              zIndex: 6,
            }
          : undefined,
      });
      alternativeIndex += 1;
    });
    scene.routes.forEach(function (route) {
      if (!route.selected || route.path.length < 2) return;
      next.push({
        id: route.id,
        path: route.path,
        style: style.route,
        profileColor: routeColor(style, route),
        zIndex: 3,
        label: route.label
          ? { route: route, at: route.labelAt ?? middle(route.path), tone: 'accent', zIndex: 7 }
          : undefined,
      });
    });
    (scene.unverified || []).forEach(function (span) {
      if (span.path.length > 1)
        next.push({
          id: span.id,
          path: span.path,
          style: style.unverified,
          profileColor: routeColor(style, span),
          zIndex: 4,
        });
    });
    (scene.routeConditions || []).forEach(function (condition) {
      if (condition.path.length > 1)
        next.push({
          id: condition.id,
          path: condition.path,
          style: style.routeConditions[condition.kind],
          zIndex: ROUTE_CONDITION_Z_INDEX[condition.kind],
        });
    });
    return next;
  }

  function updatePaths(next: RoutePath[]): boolean {
    const canReuse =
      next.length === paths.length &&
      next.every(function (input, i) {
        const rendered = paths[i]!;
        return (
          input.id === rendered.input.id &&
          input.style === rendered.input.style &&
          input.profileColor === rendered.input.profileColor &&
          input.zIndex === rendered.input.zIndex &&
          input.label?.route.label === rendered.input.label?.route.label &&
          rendered.lines.every((line) => line.setPath) &&
          (!input.label || rendered.label?.setPosition)
        );
      });
    if (!canReuse) return false;
    next.forEach(function (input, i) {
      const rendered = paths[i]!;
      if (!samePath(input.path, rendered.input.path)) {
        const points = input.path.map((p) => toLatLng(kakao, p));
        rendered.lines.forEach((line) => line.setPath?.(points));
      }
      if (
        input.label &&
        rendered.input.label &&
        !samePosition(input.label.at, rendered.input.label.at)
      )
        rendered.label?.setPosition?.(toLatLng(kakao, input.label.at));
      rendered.input = input;
    });
    return true;
  }

  function drawGeometry(scene: MapScene, nextPaths: RoutePath[]): void {
    clearGeometry();
    (scene.areas || []).forEach(function (a) {
      const rings = a.rings.filter(function (r) {
        return r.length >= 3;
      });
      if (rings.length === 0) return;
      const st = style.area[a.kind];
      geometry.push(
        new kakao.maps.Polygon({
          map: map,
          path: rings.map(function (r) {
            return r.map(function (p) {
              return toLatLng(kakao, p);
            });
          }),
          strokeWeight: st.weight,
          strokeColor: st.stroke,
          strokeOpacity: 0.9,
          strokeStyle: st.dash,
          fillColor: st.fill,
          fillOpacity: st.fillOpacity,
          zIndex: -1,
        }),
      );
    });
    (scene.envLines || []).forEach(function (e) {
      if (e.path.length < 2) return;
      const ramp = style.env[e.ramp];
      geometry.push(
        new kakao.maps.Polyline({
          map: map,
          path: e.path.map(function (p) {
            return toLatLng(kakao, p);
          }),
          strokeWeight: style.env.weight,
          strokeColor: ramp[e.step] as string,
          strokeOpacity: 0.9,
          strokeStyle: 'solid',
          zIndex: 0,
        }),
      );
    });
    (scene.segments || []).forEach(function (seg) {
      const segStyle = style.vuln[seg.level];
      seg.paths.forEach(function (path) {
        if (path.length > 1) geometry.push(...drawLine(kakao, map, path, segStyle, 0));
      });
    });
    paths = nextPaths.map(function (input) {
      const lines = drawLine(kakao, map, input.path, input.style, input.zIndex, input.profileColor);
      geometry.push(...lines);
      const label = input.label ? routeLabel(input.label, input.profileColor) : undefined;
      if (label) geometry.push(label);
      return { input: input, lines: lines, label: label };
    });
    (scene.hot || [])
      .filter(function (h) {
        return h.path.length > 1;
      })
      .forEach(function (h) {
        geometry.push(...drawLine(kakao, map, h.path, style.hot, ROUTE_CAUTION_Z_INDEX));
      });
    scene.blocked.forEach(function (b) {
      if (b.path.length > 1)
        geometry.push(...drawLine(kakao, map, b.path, style.blocked, ROUTE_CAUTION_Z_INDEX));
    });
    hazards = hazardSpots(scene.blocked);
    drawHazards();
    (scene.dots || []).forEach(function (d) {
      geometry.push(overlay(kakao, map, d.position, dotEl(doc, style, d.kind), 6, 0.5));
    });
  }

  function drawMarker(m: MapMarker): RenderedMarker {
    if (m.kind === 'ME') {
      return { input: m, ...meOverlay(m.position) };
    }
    if (m.kind === 'FAVORITE') {
      return {
        input: m,
        shape: overlay(kakao, map, m.position, starPin(doc, style, m.label), 8, 0.5),
      };
    }
    const tone =
      m.kind === 'POINT' ? (m.muted ? 'muted' : 'plain') : m.kind === 'BUS' ? 'bus' : 'accent';
    const press = m.interactive ? options.onMarkerPress : undefined;
    const feature = m.kind === 'POINT' ? m.routeFeature : undefined;
    const secondary = !feature && press !== undefined && m.kind === 'POINT';
    const liveBus =
      m.kind === 'BUS' && m.liveBus ? liveBusMarker(doc, style, m, press !== undefined) : undefined;
    if (liveBus) liveBus.silhouette.style.transform = busTransform;
    const content =
      liveBus?.control ??
      (feature && style.routeFeatureGlyphs
        ? featurePin(doc, style, feature, m.label)
        : secondary
          ? searchDot(doc, style, m.label)
          : labelChip(doc, style, m.label, tone, press !== undefined));
    if (press && content.addEventListener) {
      content.setAttribute('data-modu-marker', m.id);
      content.addEventListener('click', function (event) {
        event?.stopPropagation?.();
        press(m.id);
      });
    }
    return {
      input: m,
      button: press ? content : undefined,
      liveBus,
      shape: overlay(
        kakao,
        map,
        m.position,
        content,
        feature ? 5 : m.kind === 'BUS' || (press && m.kind === 'END') ? 10 : 9,
        feature || secondary || liveBus ? 0.5 : undefined,
        press !== undefined,
      ),
    };
  }

  function updateMarkers(next: MapMarker[]): void {
    const previous = new Map(markers.map((marker) => [marker.input.id, marker]));
    markers = next.map(function (input) {
      const rendered = previous.get(input.id);
      if (!rendered) return drawMarker(input);
      previous.delete(input.id);
      const current = rendered.input;
      const stationary = samePosition(input.position, current.position);
      if (
        input.kind === current.kind &&
        input.routeFeature === current.routeFeature &&
        (rendered.liveBus
          ? busNumber(input) === busNumber(current)
          : input.label === current.label) &&
        input.muted === current.muted &&
        input.interactive === current.interactive &&
        Boolean(input.liveBus) === Boolean(current.liveBus) &&
        busColor(input) === busColor(current) &&
        (stationary || rendered.shape.setPosition)
      ) {
        if (!stationary) moveMarker(rendered, input.position, input.liveBus?.estimated === true);
        if (
          rendered.liveBus &&
          (input.label !== current.label || input.liveBus?.estimated !== current.liveBus?.estimated)
        ) {
          updateBusStatus(rendered.liveBus, input);
        }
        rendered.input = input;
        return rendered;
      }
      const restoreFocus = rendered.button && rendered.button === doc.activeElement;
      removeMarker(rendered);
      const replacement = drawMarker(input);
      if (restoreFocus) replacement.button?.focus?.({ preventScroll: true });
      return replacement;
    });
    previous.forEach(removeMarker);
  }

  function setScene(scene: MapScene): void {
    if (destroyed || previousScene === scene) return;
    const previous = previousScene;
    const sameStaticGeometry =
      previous &&
      STATIC_LAYERS.every(function (layer) {
        return (
          previous[layer] === scene[layer] || (!previous[layer]?.length && !scene[layer]?.length)
        );
      });
    if (
      !sameStaticGeometry ||
      previous?.routes !== scene.routes ||
      previous.unverified !== scene.unverified ||
      previous.routeConditions !== scene.routeConditions
    ) {
      const nextPaths = routePaths(scene);
      if (!sameStaticGeometry || !updatePaths(nextPaths)) drawGeometry(scene, nextPaths);
    }
    if (previous?.markers !== scene.markers) updateMarkers(scene.markers);
    previousScene = scene;
  }

  function fitTo(points: LatLng[], padding?: MapPadding): void {
    if (points.length === 0) return;
    paddedCenter = null;
    endFollow();
    if (points.length === 1) {
      centerOn(toLatLng(kakao, points[0]!));
      return;
    }
    const bounds = new kakao.maps.LatLngBounds();
    points.forEach(function (p) {
      bounds.extend(toLatLng(kakao, p));
    });
    const pad = padding || { top: 48, right: 48, bottom: 48, left: 48 };
    map.setBounds(bounds, pad.top, pad.right, pad.bottom, pad.left);
  }

  function applyPaddedCenter(position: LatLng, padding: MapPadding): void {
    const center = toLatLng(kakao, position);
    const projection = map.getProjection?.();
    const Point = kakao.maps.Point;
    if (!projection || !Point) {
      centerOn(center);
      return;
    }
    const target = projection.containerPointFromCoords(center);
    centerOn(
      projection.coordsFromContainerPoint(
        new Point(
          target.x + (padding.right - padding.left) / 2,
          target.y + (padding.bottom - padding.top) / 2,
        ),
      ),
    );
  }

  function applyFollowCenter(camera: MapFollowCamera): void {
    const center = toLatLng(kakao, camera.center);
    const { clientHeight = 0 } = (container as { clientHeight?: number } | null) ?? {};
    const visibleHeight = clientHeight - camera.insetTop - camera.insetBottom;
    const projection = map.getProjection?.();
    const Point = kakao.maps.Point;
    if (visibleHeight <= 0 || !projection || !Point) {
      centerOn(center);
      return;
    }
    const anchorY = camera.insetTop + visibleHeight * (2 / 3);
    const target = projection.containerPointFromCoords(center);
    const offsetY = anchorY - clientHeight / 2;
    centerOn(projection.coordsFromContainerPoint(new Point(target.x, target.y - offsetY)));
  }

  function setFollowCamera(camera: MapFollowCamera): void {
    const allowPan = camera.allowPan === true;
    // Ignore tracking updates still in flight when the user moved the map.
    if (allowPan && suspendedFollow && camera.recenterKey === suspendedFollow.recenterKey) return;
    suspendedFollow = null;
    paddedCenter = null;
    if (!followCamera || (followCamera.allowPan === true) !== allowPan)
      map.setDraggable?.(allowPan);
    const recenter = !followCamera || followCamera.recenterKey !== camera.recenterKey;
    if (recenter && options.level !== map.getLevel()) {
      map.setLevel(options.level, { animate: false });
    }
    followCamera = camera;
    applyFollowCenter(camera);
  }

  function endFollow(): void {
    if (!followCamera) return;
    if (!followCamera.allowPan) map.setDraggable?.(true);
    followCamera = null;
  }

  function zoomTo(level: number): number {
    const next = Math.min(options.maxLevel, Math.max(options.minLevel, level));
    if (next !== map.getLevel()) {
      map.setLevel(next, { animate: false });
      if (followCamera) applyFollowCenter(followCamera);
    }
    return map.getLevel();
  }

  return {
    map: map,
    setScene: setScene,
    setTrackedMarker: setTrackedMarker,
    clear: clear,
    destroy: destroy,
    getLevel: function () {
      return map.getLevel();
    },
    zoomIn: function () {
      return zoomTo(map.getLevel() - 1);
    },
    zoomOut: function () {
      return zoomTo(map.getLevel() + 1);
    },
    setCenter: function (center: LatLng, padding?: MapPadding) {
      endFollow();
      paddedCenter = padding ? { center, padding } : null;
      if (padding) applyPaddedCenter(center, padding);
      else centerOn(toLatLng(kakao, center));
    },
    setFollowCamera: setFollowCamera,
    fitTo: fitTo,
    setSatellite: function (on: boolean) {
      const types = kakao.maps.MapTypeId;
      if (!types || typeof map.setMapTypeId !== 'function') return;
      map.setMapTypeId(on ? types.HYBRID : types.ROADMAP);
    },
    setHeading: setHeading,
  };
}

export interface MountConfig extends ModuMapOptions {
  appKey: string;
  timeoutMs: number;
}

export function mountModuMap(
  win: MapWindow,
  container: unknown,
  config: MountConfig,
  signal?: AbortSignal,
): Promise<ModuMapController> {
  return new Promise(function (resolve, reject) {
    let settled = false;
    let sdk: KakaoNamespace | undefined;
    let controller: ModuMapController | undefined;
    const timer = win.setTimeout(function () {
      fail('TIMEOUT');
    }, config.timeoutMs);
    function cleanup(): void {
      win.clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (controller) sdk?.maps.event.removeListener(controller.map, 'tilesloaded', onTiles);
    }
    function fail(reason: string): void {
      if (settled) return;
      settled = true;
      cleanup();
      controller?.destroy();
      reject(new Error(reason));
    }
    function abort(): void {
      fail('ABORTED');
    }
    function onTiles(): void {
      if (settled || !controller) return;
      settled = true;
      cleanup();
      resolve(controller);
    }
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort);
    loadKakaoSdk(win, config.appKey).then(
      function (kakao) {
        if (settled) return;
        sdk = kakao;
        try {
          controller = createModuMap(kakao, win.document, container, config);
          kakao.maps.event.addListener(controller.map, 'tilesloaded', onTiles);
        } catch {
          fail('MAP_ERROR');
        }
      },
      function (error: unknown) {
        fail(error instanceof Error ? error.message : 'SDK_LOAD_FAILED');
      },
    );
  });
}

export function applyMapCommand(controller: ModuMapController, command: MapCommand): number {
  if (command.type === 'zoomIn') return controller.zoomIn();
  if (command.type === 'zoomOut') return controller.zoomOut();
  if (command.type === 'setScene') controller.setScene(command.scene);
  if (command.type === 'setTrackedMarker') controller.setTrackedMarker(command.marker);
  if (command.type === 'setCenter') controller.setCenter(command.center, command.padding);
  if (command.type === 'setFollowCamera') controller.setFollowCamera(command.camera);
  if (command.type === 'fitTo') controller.fitTo(command.points, command.padding);
  if (command.type === 'setSatellite') controller.setSatellite(command.on);
  if (command.type === 'setHeading') controller.setHeading(command.heading);
  return controller.getLevel();
}

export interface WebViewBootConfig extends MountConfig {
  scene: MapScene;
  containerId: string;
  reportDragStart?: boolean;
  reportDragEnd?: boolean;
  reportMapPress?: boolean;
}

export interface WebViewWindow extends MapWindow {
  document: MapDocument & { getElementById(id: string): unknown };
  ReactNativeWebView?: { postMessage(message: string): void };
  moduCommand?: (command: MapCommand) => void;
}

export type MapBridgeMessage =
  | { type: 'ready'; level: number }
  | { type: 'level'; level: number }
  | { type: 'error'; reason: string }
  | { type: 'route'; id: string }
  | { type: 'marker'; id: string }
  | ({ type: 'mapPress' } & MapPress)
  | { type: 'dragStart' }
  | { type: 'dragEnd'; lat: number; lng: number };

export function bootWebViewMap(win: WebViewWindow, config: WebViewBootConfig): void {
  function post(message: MapBridgeMessage): void {
    if (win.ReactNativeWebView) win.ReactNativeWebView.postMessage(JSON.stringify(message));
  }
  const options: MountConfig = {
    ...config,
    onRoutePress: function (id: string) {
      post({ type: 'route', id: id });
    },
    onMarkerPress: function (id: string) {
      post({ type: 'marker', id: id });
    },
    ...(config.reportMapPress
      ? { onMapPress: (press: MapPress) => post({ type: 'mapPress', ...press }) }
      : {}),
    ...(config.reportDragStart
      ? {
          onDragStart: function () {
            post({ type: 'dragStart' });
          },
        }
      : {}),
    ...(config.reportDragEnd
      ? {
          onDragEnd: function (center: LatLng) {
            post({ type: 'dragEnd', lat: center.lat, lng: center.lng });
          },
        }
      : {}),
  };
  mountModuMap(win, win.document.getElementById(config.containerId), options).then(
    function (controller) {
      controller.setScene(config.scene);
      let reportedLevel = controller.getLevel();
      win.moduCommand = function (command: MapCommand) {
        const level = applyMapCommand(controller, command);
        if (
          level !== reportedLevel &&
          command.type !== 'setHeading' &&
          command.type !== 'setTrackedMarker'
        ) {
          reportedLevel = level;
          post({ type: 'level', level: level });
        }
      };
      post({ type: 'ready', level: reportedLevel });
    },
    function (error: unknown) {
      post({ type: 'error', reason: error instanceof Error ? error.message : 'MAP_ERROR' });
    },
  );
}
