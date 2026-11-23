import type { EventText, GuidanceEventType, HapticId, Priority } from './events.ts';

export interface QueueItem {
  id: number;
  key: string;
  type: GuidanceEventType | 'STATUS' | 'INFO';
  priority: Priority;
  seq?: number;
  text: EventText;
  haptic?: { id: HapticId; repeat?: number };
}

export const DEDUPE_MS = 10_000;
export const STATUS_DEDUPE_MS = 60_000;

export type PushResult = 'queued' | 'duplicate' | 'held';

export function createGuidanceQueue() {
  let items: QueueItem[] = [];
  const lastAt = new Map<string, number>();
  let uncertain = false;

  function push(item: QueueItem, now: number): PushResult {
    if (uncertain && item.priority === 2) return 'held';
    const window = item.priority === 3 ? STATUS_DEDUPE_MS : DEDUPE_MS;
    const prev = lastAt.get(item.key);
    if (prev !== undefined && now - prev < window) return 'duplicate';
    lastAt.set(item.key, now);
    if (item.priority === 2 && item.seq !== undefined) {
      items = items.filter((q) => !(q.priority === 2 && q.seq === item.seq));
    }
    items.push(item);
    items.sort((a, b) => a.priority - b.priority || a.id - b.id);
    return 'queued';
  }

  return {
    push,
    next: (): QueueItem | undefined => items.shift(),
    size: () => items.length,
    peek: (): readonly QueueItem[] => items,
    remove(key: string): void {
      items = items.filter((item) => item.key !== key);
      lastAt.delete(key);
    },
    setUncertain(on: boolean) {
      uncertain = on;
      if (on) items = items.filter((q) => q.priority !== 2);
    },
    clear() {
      items = [];
      lastAt.clear();
    },
  };
}

export type GuidanceQueue = ReturnType<typeof createGuidanceQueue>;
