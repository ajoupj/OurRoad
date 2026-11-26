import { scaledFontSize, type TextScaleName } from '../text-scale.ts';
import { color, colorAt, colorMode, mapLine, type ColorMode } from '../tokens.ts';

export interface LatLng {
  lat: number;
  lng: number;
}

export const MAP_ROUTE_PROFILE_TONES = {
  DEFAULT: 'route.profile-default',
  MOBILITY: 'brand.route',
  SAFETY: 'route.profile-safety',
  COMFORT: 'route.profile-comfort',
  REST: 'route.profile-rest',
} as const;

export type MapRouteProfile = keyof typeof MAP_ROUTE_PROFILE_TONES;

export function mapRouteProfileColor(profile: MapRouteProfile, mode?: ColorMode): string {
  return colorAt(MAP_ROUTE_PROFILE_TONES[profile], mode);
}

const ROUTE_CANDIDATE_TONES = [
  'brand.route',
  'route.profile-safety',
  'brand.teal',
  'route.profile-rest',
  'route.profile-default',
] as const;

export const mapRouteCandidateTone = (rank: number) =>
  ROUTE_CANDIDATE_TONES[rank - 1] ?? ROUTE_CANDIDATE_TONES[0];

export const MAP_ROUTE_CONDITION_TONES = {
  GREEN: 'route.condition-green',
  SHADE: 'route.condition-shade',
  CROSSING: 'route.condition-crossing',
} as const;

export type MapRouteConditionKind = keyof typeof MAP_ROUTE_CONDITION_TONES;

export function mapRouteConditionColor(kind: MapRouteConditionKind, mode?: ColorMode): string {
  return colorAt(MAP_ROUTE_CONDITION_TONES[kind], mode);
}

export interface MapRouteLine {
  id: string;
  path: LatLng[];
  selected: boolean;
  profile?: MapRouteProfile;
  candidateRank?: number;
  label?: string;
  labelAt?: LatLng;
}

export interface MapRouteConditionLine {
  id: string;
  path: LatLng[];
  kind: MapRouteConditionKind;
}

export interface MapHotLine {
  id: string;
  path: LatLng[];
}

export interface MapUnverifiedLine {
  id: string;
  path: LatLng[];
  profile?: MapRouteProfile;
  candidateRank?: number;
}

export type MapHazardKind =
  'STAIRS' | 'STEEP_SLOPE' | 'KERB' | 'NARROW' | 'CONSTRUCTION' | 'DISCONTINUITY' | 'IMPASSABLE';

export interface MapBlockedLine {
  id: string;
  path: LatLng[];
  label: string;
  kind?: MapHazardKind;
  onRoute?: boolean;
}

export type MapMarkerKind = 'START' | 'END' | 'POINT' | 'ME' | 'BUS' | 'FAVORITE';

export interface MapMarker {
  id: string;
  kind: MapMarkerKind;
  position: LatLng;
  label: string;
  muted?: boolean;
  interactive?: boolean;
  routeFeature?: Exclude<MapRouteConditionKind, 'CROSSING'>;
  liveBus?: { color?: string | null; routeNumber?: string; estimated?: boolean };
}

export type VulnLevel = 'VERY_HIGH' | 'HIGH' | 'CAUTION' | 'GOOD' | 'NO_DATA';
export const VULN_LEVELS: VulnLevel[] = ['VERY_HIGH', 'HIGH', 'CAUTION', 'GOOD', 'NO_DATA'];

export interface MapSegmentLine {
  id: string;
  paths: LatLng[][];
  level: VulnLevel;
}

export type EnvRamp = 'LST' | 'NDVI' | 'DEM';
export interface MapEnvLine {
  id: string;
  path: LatLng[];
  ramp: EnvRamp;
  step: 0 | 1 | 2 | 3 | 4;
}

export type MapDotKind = 'REPORT' | 'REPORT_REVIEW' | 'FACILITY' | 'BUS_STOP';
export interface MapDot {
  id: string;
  kind: MapDotKind;
  position: LatLng;
}

export type MapAreaKind = 'ACCIDENT' | 'ZONE';
export interface MapArea {
  id: string;
  kind: MapAreaKind;
  rings: LatLng[][];
}

export interface MapScene {
  routes: MapRouteLine[];
  blocked: MapBlockedLine[];
  markers: MapMarker[];
  routeConditions?: MapRouteConditionLine[];
  unverified?: MapUnverifiedLine[];
  hot?: MapHotLine[];
  segments?: MapSegmentLine[];
  envLines?: MapEnvLine[];
  dots?: MapDot[];
  areas?: MapArea[];
}

export const EMPTY_SCENE: MapScene = { routes: [], blocked: [], markers: [] };

export const DEFAULT_MAP_CENTER: LatLng = { lat: 37.2658, lng: 127.0 };
export const MAP_LEVEL = { min: 1, max: 14, initial: 3 } as const;
export const MAP_LOAD_TIMEOUT_MS = 10_000;

export interface LineStyle {
  color: string;
  weight: number;
  casingColor: string;
  casingWeight: number;
  dash: 'solid' | 'dot' | 'longdash' | 'shortdash' | 'shortdot';
}

export interface MapStyle {
  routeFeatureGlyphs?: { tree: string; shadeGround: string; stairs: string };
  route: LineStyle;
  alternative: LineStyle;
  routeProfileColors?: Record<MapRouteProfile, string>;
  routeCandidateColors?: readonly string[];
  routeConditions: Record<MapRouteConditionKind, LineStyle>;
  blocked: LineStyle;
  unverified: LineStyle;
  hot: LineStyle;
  vuln: Record<VulnLevel, LineStyle>;
  label: {
    ink: string;
    surface: string;
    border: string;
    accent: string;
    accentInk: string;
    danger: string;
    fontFamily: string;
    fontSize: number;
  };
  me: {
    fill: string;
    ring: string;
    halo: string;
    beam: string;
    beamFade: string;
    beamSize: number;
  };
  favorite: { star: string; starInk: string };
  hazard: { onRoute: number; nearby: number; mergeM: number };
  env: Record<EnvRamp, readonly string[]> & { weight: number };
  area: Record<
    MapAreaKind,
    { stroke: string; fill: string; fillOpacity: number; weight: number; dash: LineStyle['dash'] }
  >;
  dot: {
    report: string;
    review: string;
    facility: string;
    busStop: string;
    ring: string;
    glyph: string;
  };
}

export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}

const FONT_STACK =
  "Pretendard, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

export function mapStyle(opts: { textScale?: TextScaleName; mode?: ColorMode } = {}): MapStyle {
  const casing = color.route.casing;
  const mode = opts.mode ?? colorMode();
  return {
    routeFeatureGlyphs: {
      // Shared 24-unit glyphs match the walking condition controls on the route sheet.
      tree: 'M12 20.5 V15 M9.3 15.6 C7.8 16 6.4 15.4 5.8 14.1 C2.4 13.4 2.3 8.5 5.6 7.5 C6.2 7.2 6.9 7.2 7.6 7.3 C8 2.1 15.5 1.4 16.5 7.2 C20.9 6.5 23 12.6 18.1 14.1 C17.4 16.3 14.6 17 12 15.1 C11 15.9 10.2 16 9.3 15.6 Z',
      shadeGround: 'M3.2 20.1 a8.8 2.3 0 1 0 17.6 0 a8.8 2.3 0 1 0 -17.6 0 Z',
      stairs: 'M3 19 H7.5 V14.5 H12 V10 H16.5 V5.5 H21',
    },
    routeProfileColors: {
      DEFAULT: mapRouteProfileColor('DEFAULT', mode),
      MOBILITY: mapRouteProfileColor('MOBILITY', mode),
      SAFETY: mapRouteProfileColor('SAFETY', mode),
      COMFORT: mapRouteProfileColor('COMFORT', mode),
      REST: mapRouteProfileColor('REST', mode),
    },
    routeCandidateColors: ROUTE_CANDIDATE_TONES.map((tone) => colorAt(tone, mode)),
    routeConditions: {
      GREEN: {
        color: mapRouteConditionColor('GREEN', mode),
        weight: mapLine.condition.greenStroke,
        casingColor: casing,
        casingWeight: 0,
        dash: 'solid',
      },
      SHADE: {
        color: mapRouteConditionColor('SHADE', mode),
        weight: mapLine.condition.shadeStroke,
        casingColor: casing,
        casingWeight: 0,
        dash: 'shortdash',
      },
      CROSSING: {
        color: mapRouteConditionColor('CROSSING', mode),
        weight: mapLine.condition.crossingStroke,
        casingColor: casing,
        casingWeight: mapLine.condition.crossingCasing,
        dash: 'shortdot',
      },
    },
    route: {
      color: colorAt('route.verified', mode),
      weight: mapLine.verified.stroke,
      casingColor: casing,
      casingWeight: mapLine.verified.casing,
      dash: 'solid',
    },
    alternative: {
      color: colorAt('route.alt', mode),
      weight: mapLine.alternative.stroke,
      casingColor: casing,
      casingWeight: mapLine.alternative.casing,
      dash: 'solid',
    },
    blocked: {
      color: colorAt('status.danger', mode),
      weight: mapLine.blocked.stroke,
      casingColor: casing,
      casingWeight: mapLine.blocked.casing,
      dash: 'solid',
    },
    unverified: {
      color: colorAt('route.verified', mode),
      weight: mapLine.verified.stroke,
      casingColor: colorAt('route.verified', mode),
      casingWeight: mapLine.verified.stroke,
      dash: 'solid',
    },
    hot: {
      color: colorAt('brand.coral', mode),
      weight: mapLine.hot.stroke,
      casingColor: casing,
      casingWeight: mapLine.hot.casing,
      dash: 'solid',
    },
    vuln: {
      VERY_HIGH: {
        color: color.vuln.VERY_HIGH,
        weight: 7,
        casingColor: casing,
        casingWeight: 11,
        dash: 'solid',
      },
      HIGH: {
        color: color.vuln.HIGH,
        weight: 6,
        casingColor: casing,
        casingWeight: 10,
        dash: 'longdash',
      },
      CAUTION: {
        color: color.vuln.CAUTION,
        weight: 5,
        casingColor: color.vuln.CAUTION_casing,
        casingWeight: 9,
        dash: 'shortdash',
      },
      GOOD: {
        color: color.vuln.GOOD,
        weight: 4,
        casingColor: casing,
        casingWeight: 8,
        dash: 'dot',
      },
      NO_DATA: {
        color: color.vuln.NO_DATA,
        weight: 3,
        casingColor: casing,
        casingWeight: 6,
        dash: 'shortdot',
      },
    },
    label: {
      ink: color.ink['900'],
      surface: color.surface.card,
      border: color.line.control,
      accent: color.route.verified,
      accentInk: color.ink.inverse,
      danger: color.status.danger,
      fontFamily: FONT_STACK,
      fontSize: scaledFontSize(15, opts.textScale ?? 'DEFAULT'),
    },
    me: {
      fill: color.route.verified,
      ring: color.route.casing,
      halo: color.route['me-halo'],
      beam: rgba(color.route.verified, mapLine.meBeam.alpha),
      beamFade: rgba(color.route.verified, 0),
      beamSize: mapLine.meBeam.size,
    },
    favorite: { star: color.brand.coral, starInk: color.ink.inverse },
    hazard: {
      onRoute: mapLine.hazard.onRoute,
      nearby: mapLine.hazard.nearby,
      mergeM: mapLine.hazard.mergeM,
    },
    env: { LST: color.env.lst, NDVI: color.env.ndvi, DEM: color.env.dem, weight: 6 },
    area: {
      ACCIDENT: {
        stroke: color.status.danger,
        fill: color.status.danger,
        fillOpacity: 0.16,
        weight: 2,
        dash: 'solid',
      },
      ZONE: {
        stroke: color.brand.teal,
        fill: color.brand.teal,
        fillOpacity: 0.07,
        weight: 2,
        dash: 'shortdash',
      },
    },
    dot: {
      report: color.brand.coral,
      review: color.ink['900'],
      facility: color.brand.route,
      busStop: color.ink['600'],
      ring: color.surface.card,
      glyph: color.ink.inverse,
    },
  };
}

export const envStep = (p: number): 0 | 1 | 2 | 3 | 4 =>
  Math.min(4, Math.max(0, Math.floor(p * 5))) as 0 | 1 | 2 | 3 | 4;

export const clampLevel = (level: number): number =>
  Math.min(MAP_LEVEL.max, Math.max(MAP_LEVEL.min, Math.round(level)));
