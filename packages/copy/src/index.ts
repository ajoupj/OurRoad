import { admin } from './ko-KR/admin.ts';
import { bus } from './ko-KR/bus.ts';
import { vision } from './ko-KR/vision.ts';
import { common } from './ko-KR/common.ts';
import { disclaimer } from './ko-KR/disclaimer.ts';
import { env } from './ko-KR/env.ts';
import { shade } from './ko-KR/shade.ts';
import { error } from './ko-KR/error.ts';
import { extras } from './ko-KR/extras.ts';
import { facilities } from './ko-KR/facilities.ts';
import { guidance } from './ko-KR/guidance.ts';
import { home } from './ko-KR/home.ts';
import { map } from './ko-KR/map.ts';
import { onboarding } from './ko-KR/onboarding.ts';
import { profile } from './ko-KR/profile.ts';
import { report } from './ko-KR/report.ts';
import { route } from './ko-KR/route.ts';
import { search } from './ko-KR/search.ts';
import { settings } from './ko-KR/settings.ts';
import { stations } from './ko-KR/stations.ts';
import type { CopyEntry } from './types.ts';

export type { CopyEntry } from './types.ts';

const ko = {
  ...common,
  ...onboarding,
  ...settings,
  ...guidance,
  ...facilities,
  ...stations,
  ...map,
  ...home,
  ...bus,
  ...vision,
  ...search,
  ...report,
  ...route,
  ...profile,
  ...disclaimer,
  ...env,
  ...shade,
  ...error,
  ...admin,
  ...extras,
} as const;

export type CopyKey = keyof typeof ko;
export type Params = Record<string, string | number>;

const fill = (template: string, params?: Params): string =>
  params
    ? template.replace(/\{(\w+)\}/g, (_, name: string) =>
        name in params ? String(params[name]) : `{${name}}`,
      )
    : template;

const entry = (key: CopyKey): CopyEntry => ko[key];

export function t(key: CopyKey, params?: Params): string {
  const e = entry(key);
  return fill(typeof e === 'string' ? e : e.screen, params);
}

export function tSpeech(key: CopyKey, params?: Params): string {
  const e = entry(key);
  return fill(typeof e === 'string' ? e : e.speech, params);
}

export function isCopyKey(key: string): key is CopyKey {
  return Object.hasOwn(ko, key);
}

export const copyKeys = Object.keys(ko) as CopyKey[];
