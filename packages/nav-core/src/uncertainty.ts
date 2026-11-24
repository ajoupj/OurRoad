import { dist, type XY } from './geo.ts';
import type { NavPolicy } from './policy.ts';

export interface Fix {
  lat: number;
  lng: number;
  accuracy_m: number;
  t: number;
  speed_mps?: number | null;
}

export type UncertaintyChange = 'entered' | 'recovered' | null;

export function createUncertainty(policy: NavPolicy) {
  const loc = policy.location;
  let uncertain = false;
  let ref: { t: number; xy: XY } | null = null;
  let lastFixT: number | null = null;
  let speed = 0;
  let streak = 0;

  const moving = () => speed > policy.moving_speed_mps;

  function markUncertain(): 'entered' | null {
    if (uncertain) return null;
    uncertain = true;
    streak = 0;
    return 'entered';
  }

  function onFix(fix: Fix, xy: XY): UncertaintyChange {
    const accurate = fix.accuracy_m <= loc.uncertain_accuracy_m;
    const jump =
      ref !== null && fix.t - ref.t <= loc.jump_window_s * 1000 && dist(xy, ref.xy) > loc.jump_m;
    if (accurate && ref !== null && !jump && fix.t > ref.t) {
      const computed = dist(xy, ref.xy) / ((fix.t - ref.t) / 1000);
      speed = typeof fix.speed_mps === 'number' && fix.speed_mps >= 0 ? fix.speed_mps : computed;
    } else if (typeof fix.speed_mps === 'number' && fix.speed_mps >= 0) {
      speed = fix.speed_mps;
    }
    lastFixT = fix.t;
    if (accurate) ref = { t: fix.t, xy };
    const good = accurate && !jump;
    if (!uncertain) {
      return good ? null : markUncertain();
    }
    streak = good ? streak + 1 : 0;
    const need = moving() ? loc.recover_good_fixes : 1;
    if (streak >= need) {
      uncertain = false;
      streak = 0;
      return 'recovered';
    }
    return null;
  }

  function onTick(t: number): UncertaintyChange {
    if (uncertain || lastFixT === null) return null;
    if (moving() && t - lastFixT >= policy.no_fix_uncertain_s * 1000) {
      return markUncertain();
    }
    return null;
  }

  return {
    onFix,
    onTick,
    markUncertain,
    isUncertain: () => uncertain,
  };
}
