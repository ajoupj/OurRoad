import { AppState } from 'react-native';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { outbox } from './outbox.ts';

export const OUTBOX_BACKOFF_MS = [60_000, 120_000, 240_000, 480_000] as const;

export interface AutoSendDeps {
  isActive: () => boolean;
  onActive: (cb: () => void) => () => void;
  flush: () => Promise<{ sent: number; left: number }>;
  onAdded: (cb: () => void) => () => void;
}

const defaultDeps = (): AutoSendDeps => ({
  isActive: () => AppState.currentState === 'active',
  onActive: (cb) => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') cb();
    });
    return () => sub.remove();
  },
  flush: () => outbox.flush(),
  onAdded: (cb) => outbox.onAdded(cb),
});

export function startOutboxAutoSend(overrides?: AutoSendDeps): () => void {
  if (usesDirectNativeApi && !overrides) return () => undefined;
  const deps = overrides ?? defaultDeps();
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    const delay = OUTBOX_BACKOFF_MS[Math.min(attempt, OUTBOX_BACKOFF_MS.length - 1)]!;
    attempt += 1;
    timer = setTimeout(() => void run(), delay);
  };

  const run = async () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (stopped || !deps.isActive()) return;
    const r = await deps.flush().catch(() => ({ sent: 0, left: 1 }));
    if (r.left > 0) schedule();
    else attempt = 0;
  };

  void run();
  const offActive = deps.onActive(() => {
    attempt = 0;
    void run();
  });
  const offAdded = deps.onAdded(() => {
    attempt = 0;
    schedule();
  });
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    offActive();
    offAdded();
  };
}
