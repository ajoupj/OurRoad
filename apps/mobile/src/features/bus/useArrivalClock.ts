import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

const isForeground = (state: typeof AppState.currentState) =>
  state !== 'background' && state !== 'inactive';

export function useArrivalClock(running: boolean, reference: number, endsAt: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    let foreground = isForeground(AppState.currentState);
    const tick = () => {
      if (!foreground) return;
      const time = Date.now();
      setNow((previous) => (time < endsAt ? time : Math.max(previous, endsAt)));
      if (time >= endsAt) return;
      const nextSecond = 1000 - (Math.max(0, time - reference) % 1000);
      const delay = time < reference ? reference - time + nextSecond : nextSecond;
      timer = setTimeout(tick, Math.min(delay, endsAt - time));
    };
    let timer = foreground ? setTimeout(tick, 0) : undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      const next = isForeground(state);
      if (next === foreground) return;
      foreground = next;
      clearTimeout(timer);
      if (foreground) timer = setTimeout(tick, 0);
    });
    return () => {
      foreground = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [endsAt, reference, running]);
  return now;
}
