import { haptics } from '@modu/ui';
import * as Haptics from 'expo-haptics';
import { Platform, Vibration } from 'react-native';
import type { HapticId } from '../guidance-output/events.ts';
import type { HapticsPort } from '../guidance-output/output.ts';

export const REPEAT_GAP_MS = 200;
const SHORT_PULSE_MAX_MS = 120;
const CONTINUOUS_STEP_MS = 50;

function pattern(id: HapticId): readonly number[] {
  return haptics[id].pattern as readonly number[];
}

export function androidTimings(id: HapticId, repeat: number = haptics[id].repeat): number[] {
  const p = pattern(id);
  const out: number[] = [];
  for (let r = 0; r < repeat; r += 1) {
    p.forEach((ms, i) => out.push(i === 0 && r > 0 ? REPEAT_GAP_MS + ms : ms));
  }
  return out;
}

export function iosPulseTimes(id: HapticId, repeat: number = haptics[id].repeat): number[] {
  const timings = androidTimings(id, repeat);
  const times: number[] = [];
  let t = 0;
  timings.forEach((ms, i) => {
    const vibrating = i % 2 === 1;
    if (vibrating) {
      if (ms <= SHORT_PULSE_MAX_MS) times.push(t);
      else for (let s = 0; s < ms; s += CONTINUOUS_STEP_MS) times.push(t + s);
    }
    t += ms;
  });
  return times;
}

export function webVibration(
  id: HapticId,
  repeat: number = haptics[id].repeat,
): { delayMs: number; pattern: number[] } {
  const t = androidTimings(id, repeat);
  return { delayMs: t[0] ?? 0, pattern: t.slice(1) };
}

type VibrateNavigator = { vibrate?: (pattern: number | number[]) => boolean };

function webNavigator(): VibrateNavigator | null {
  return typeof navigator === 'undefined' ? null : (navigator as unknown as VibrateNavigator);
}

function iosWebTick() {
  if (typeof document === 'undefined') return;
  let label = document.getElementById('modu-haptic-tick') as HTMLLabelElement | null;
  if (!label) {
    label = document.createElement('label');
    label.id = 'modu-haptic-tick';
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
  }
  label.click();
}

let timers: ReturnType<typeof setTimeout>[] = [];

function clearTimers() {
  for (const timer of timers) clearTimeout(timer);
  timers = [];
}

export const hapticsPort: HapticsPort = {
  play(id, repeat) {
    clearTimers();
    if (Platform.OS === 'web') {
      const nav = webNavigator();
      if (nav?.vibrate) {
        const { delayMs, pattern } = webVibration(id, repeat);
        if (delayMs > 0) timers.push(setTimeout(() => nav.vibrate?.(pattern), delayMs));
        else nav.vibrate(pattern);
        return;
      }
      for (const at of iosPulseTimes(id, repeat)) {
        if (at === 0) iosWebTick();
        else timers.push(setTimeout(iosWebTick, at));
      }
      return;
    }
    if (Platform.OS !== 'ios') {
      Vibration.vibrate(androidTimings(id, repeat));
      return;
    }
    for (const at of iosPulseTimes(id, repeat)) {
      timers.push(
        setTimeout(() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        }, at),
      );
    }
  },
  stop() {
    clearTimers();
    if (Platform.OS === 'web') {
      webNavigator()?.vibrate?.(0);
      return;
    }
    Vibration.cancel();
  },
};
