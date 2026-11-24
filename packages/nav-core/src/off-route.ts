import type { NavPolicy } from './policy.ts';

export type OffRouteChange = 'off' | 'back' | null;

export function createOffRoute(policy: NavPolicy) {
  const loc = policy.location;
  let off = false;
  let count = 0;

  function onFix(accuracy: number, offset: number): OffRouteChange {
    const usable = accuracy <= loc.offroute_accuracy_m;
    if (!off) {
      count = usable && offset > loc.offroute_distance_m ? count + 1 : 0;
      if (count >= loc.offroute_fixes) {
        off = true;
        count = 0;
        return 'off';
      }
      return null;
    }
    count = usable && offset <= policy.back_on_route_m ? count + 1 : 0;
    if (count >= policy.back_on_route_fixes) {
      off = false;
      count = 0;
      return 'back';
    }
    return null;
  }

  return {
    onFix,
    resetStreak() {
      count = 0;
    },
    reset() {
      off = false;
      count = 0;
    },
    isOff: () => off,
  };
}
