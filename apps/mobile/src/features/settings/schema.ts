import {
  ConstraintKey,
  FacilityInterest,
  PreferenceKey,
  RouteLevel,
  TextScale,
  WALK_ROUTE_PROFILES,
} from '@modu/contracts';
import { z } from 'zod';
import { DEFAULT_ROUTE_LEVEL } from '../routes/level.ts';

export const PREFERENCE_MAX = 7;
const WALK_REQUEST_PREFERENCE_MAX = 8;
export const WHEELCHAIR_WIDTH_CM = { min: 50, max: 120, step: 5, initial: 70 } as const;

const RouteProfileChoice = z.enum([...WALK_ROUTE_PROFILES, 'CUSTOM']);
export type RouteProfileChoice = z.infer<typeof RouteProfileChoice>;

const PersonalRouteConditions = z.strictObject({
  constraints: z.array(ConstraintKey).max(4),
  preferences: z.array(PreferenceKey).max(PREFERENCE_MAX),
});

export const DeviceSettings = z.strictObject({
  version: z.literal(2),
  accessibility: z.strictObject({
    voice: z.boolean(),
    haptic: z.boolean(),
    text_scale: TextScale,
  }),
  constraints: z.array(ConstraintKey).max(4),
  preferences: z.array(PreferenceKey).max(PREFERENCE_MAX),
  facility_interests: z.array(FacilityInterest).max(4),
  low_floor_only: z.boolean().optional(),
  bus_auto_read: z.boolean().optional(),
  onboarding_done: z.boolean(),
  updated_at: z.string(),
  display: z
    .strictObject({
      high_contrast: z.boolean(),
      big_guide: z.boolean(),
      speech_rate: z.enum(['SLOW', 'NORMAL', 'FAST']),
      simple_home: z.boolean().optional(),
      clock_direction: z.boolean().optional(),
      near_pulse: z.boolean().optional(),
      remaining_often: z.boolean().optional(),
      auto_contrast: z.boolean().optional(),
      earphone_replay: z.boolean().optional(),
      voice_command: z.boolean().optional(),
    })
    .optional(),
  today: z
    .strictObject({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      added: z.array(ConstraintKey).max(4),
    })
    .optional(),
  wheelchair_width_cm: z
    .number()
    .int()
    .min(WHEELCHAIR_WIDTH_CM.min)
    .max(WHEELCHAIR_WIDTH_CM.max)
    .optional(),
  tired: z.strictObject({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).optional(),
  route_level: RouteLevel.optional(),
  route_profile: RouteProfileChoice.optional(),
  custom_conditions: PersonalRouteConditions.optional(),
});
export type DeviceSettings = z.infer<typeof DeviceSettings>;
export type DisplaySettings = NonNullable<DeviceSettings['display']>;
export type SpeechRate = DisplaySettings['speech_rate'];

export function busAutoReadEnabled(
  settings: DeviceSettings | null,
  screenReaderOn: boolean,
): boolean {
  return settings?.bus_auto_read ?? (screenReaderOn || settings?.accessibility.voice === true);
}

export const DEFAULT_DISPLAY: DisplaySettings = {
  high_contrast: false,
  big_guide: false,
  speech_rate: 'NORMAL',
};
export const displayOf = (s: DeviceSettings | null | undefined): DisplaySettings =>
  s?.display ?? DEFAULT_DISPLAY;

export const TODAY_CONSTRAINTS = ['AVOID_STAIRS', 'AVOID_KERB'] as const;

export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addToday(s: DeviceSettings, day: string): DeviceSettings {
  const added = TODAY_CONSTRAINTS.filter((c) => !s.constraints.includes(c));
  if (added.length === 0) return s;
  return {
    ...s,
    constraints: inOrder(ALL_CONSTRAINTS, [...s.constraints, ...added]),
    today: { date: day, added: [...(s.today?.date === day ? s.today.added : []), ...added] },
  };
}

export function removeToday(s: DeviceSettings): DeviceSettings {
  if (!s.today) return s;
  const added = s.today.added;
  const next: DeviceSettings = {
    ...s,
    constraints: s.constraints.filter((c) => !added.includes(c)),
  };
  delete next.today;
  return next;
}

export function expireToday(s: DeviceSettings, day: string): DeviceSettings {
  return s.today && s.today.date !== day ? removeToday(s) : s;
}

export const todayActive = (s: DeviceSettings | null | undefined, day: string): boolean =>
  !!s?.today && s.today.date === day && s.today.added.length > 0;

export const TIRED_PREFERENCES = [
  'PREFER_REST_SPACING',
  'PREFER_GENTLE',
  'PREFER_FEW_CROSSINGS',
] as const;

export const tiredActive = (s: DeviceSettings | null | undefined, day: string): boolean =>
  !!s?.tired && s.tired.date === day;

export function setTired(s: DeviceSettings, day: string, on: boolean): DeviceSettings {
  if (on) return { ...s, tired: { date: day } };
  const next = { ...s };
  delete next.tired;
  return next;
}

export function easyRouteOptions(
  s: DeviceSettings,
  day: string,
): { preferences: PreferenceKey[]; min_width_m?: number; pace?: 'TIRED' } {
  const tired = tiredActive(s, day);
  const tiredExtras = TIRED_PREFERENCES.filter((p) => !s.preferences.includes(p)).slice(
    0,
    WALK_REQUEST_PREFERENCE_MAX - s.preferences.length,
  );
  const preferences = tired
    ? inOrder(ALL_PREFERENCES, [...s.preferences, ...tiredExtras])
    : [...s.preferences];
  const width =
    s.wheelchair_width_cm !== undefined && s.constraints.includes('AVOID_NARROW')
      ? s.wheelchair_width_cm / 100
      : undefined;
  return {
    preferences,
    ...(width !== undefined ? { min_width_m: width } : {}),
    ...(tired ? { pace: 'TIRED' as const } : {}),
  };
}

export const routeLevelOf = (s: DeviceSettings | null | undefined): RouteLevel =>
  s?.route_level ?? DEFAULT_ROUTE_LEVEL;

export function routeProfileOf(s: DeviceSettings | null | undefined): RouteProfileChoice {
  if (!s) return 'DEFAULT';
  if (s.route_profile) return s.route_profile;
  const { constraints, preferences } = baseConditions(s);
  return s.custom_conditions || constraints.length || preferences.length ? 'CUSTOM' : 'DEFAULT';
}

export function baseConditions(s: Pick<DeviceSettings, 'constraints' | 'preferences' | 'today'>) {
  return {
    constraints: s.constraints.filter((condition) => !s.today?.added.includes(condition)),
    preferences: [...s.preferences],
  };
}

export function applyCustomRouteConditions(
  s: DeviceSettings,
  value: {
    constraints: readonly ConstraintKey[];
    preferences: readonly PreferenceKey[];
    wheelchair_width_cm?: number;
    route_level: RouteLevel;
  },
): DeviceSettings {
  const conditions = {
    constraints: inOrder(ALL_CONSTRAINTS, value.constraints),
    preferences: inOrder(ALL_PREFERENCES, value.preferences),
  };
  const next: DeviceSettings = {
    ...s,
    ...conditions,
    today: undefined,
    route_profile: 'CUSTOM',
    custom_conditions: conditions,
    route_level: value.route_level,
    wheelchair_width_cm: value.wheelchair_width_cm,
  };
  return s.today ? addToday(next, s.today.date) : next;
}

export const ALL_CONSTRAINTS = ConstraintKey.options;

export function wheelchairMode(settings: DeviceSettings | null | undefined): boolean {
  if (!settings) return false;
  return (
    (settings.wheelchair_width_cm !== undefined && settings.constraints.includes('AVOID_NARROW')) ||
    ALL_CONSTRAINTS.every((constraint) => settings.constraints.includes(constraint))
  );
}
export const ALL_PREFERENCES = PreferenceKey.options;
export const ALL_FACILITY_INTERESTS = FacilityInterest.options;

export function defaultSettings(screenReaderOn: boolean, now: string): DeviceSettings {
  return {
    version: 2,
    accessibility: { voice: screenReaderOn, haptic: true, text_scale: 'DEFAULT' },
    constraints: [],
    preferences: [],
    facility_interests: [...ALL_FACILITY_INTERESTS],
    onboarding_done: false,
    updated_at: now,
  };
}

export function withExtraConstraints(s: DeviceSettings, extra: readonly string[]): DeviceSettings {
  if (extra.length === 0) return s;
  const all = [...s.constraints, ...extra] as DeviceSettings['constraints'];
  return { ...s, constraints: inOrder(ALL_CONSTRAINTS, all) };
}

export function inOrder<T extends string>(all: readonly T[], picked: readonly T[]): T[] {
  return all.filter((v) => picked.includes(v));
}
