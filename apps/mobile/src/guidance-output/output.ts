import type { CopyKey } from '@modu/copy';
import {
  NEAR_HAPTIC,
  NEAR_QUIET_MS,
  type NearStage,
  dedupeKey,
  EVENT_OUTPUT,
  eventText,
  hapticDurationMs,
  type EventText,
  type GuidanceEvent,
  type HapticId,
} from './events.ts';
import { createGuidanceQueue, type PushResult, type QueueItem } from './queue.ts';

export interface SpeechPort {
  speak(text: string, handlers: { onEnd(): void; onError(): void }): void;
  stop(): void;
  koreanAvailable(): Promise<boolean>;
}

export interface HapticsPort {
  play(id: HapticId, repeat?: number): void;
  stop(): void;
}

export interface AnnouncerPort {
  announce(text: string): void;
}

export interface OutputPorts {
  speech: SpeechPort;
  haptics: HapticsPort;
  announcer: AnnouncerPort;
}

export interface OutputEnv {
  screenReaderOn(): boolean;
  prefs(): { voice: boolean; haptic: boolean };
  now(): number;
}

export interface BannerState {
  text: string | null;
  notice: CopyKey | null;
}

export type TtsState = 'unknown' | 'ok' | 'unavailable';

export const announceGapMs = (text: string): number => Math.max(1200, text.length * 110);

export const PREVIEW_HAPTIC_GAP_MS = 600;

export function createGuidanceOutput(ports: OutputPorts, env: OutputEnv) {
  const queue = createGuidanceQueue();
  let nextId = 1;
  let current: QueueItem | null = null;
  let gapTimer: ReturnType<typeof setTimeout> | null = null;
  let previewTimers: ReturnType<typeof setTimeout>[] = [];
  let last: QueueItem | null = null;
  let tts: TtsState = 'unknown';
  let uncertain = false;
  let lastHapticAt = -Infinity;
  let banner: BannerState = { text: null, notice: null };
  const listeners = new Set<() => void>();

  const setBanner = (patch: Partial<BannerState>) => {
    banner = { ...banner, ...patch };
    for (const l of listeners) l();
  };

  function finish(item: QueueItem): void {
    if (current !== item) return;
    current = null;
    pump();
  }

  function interrupt(): void {
    if (gapTimer) {
      clearTimeout(gapTimer);
      gapTimer = null;
    }
    if (!current) return;
    current = null;
    ports.speech.stop();
  }

  function deliver(item: QueueItem, playHaptic = true): void {
    current = item;
    if (item.type !== 'STATUS') {
      last = item;
      setBanner({ text: item.text.screen });
    }
    const { voice, haptic } = env.prefs();
    if (playHaptic && haptic && item.haptic) {
      ports.haptics.play(item.haptic.id, item.haptic.repeat);
      lastHapticAt = env.now();
    }
    if (env.screenReaderOn()) {
      ports.announcer.announce(item.text.speech);
      gapTimer = setTimeout(() => {
        gapTimer = null;
        finish(item);
      }, announceGapMs(item.text.speech));
      return;
    }
    if ((item.voice ?? voice) && tts !== 'unavailable' && item.type !== 'STATUS') {
      ports.speech.speak(item.text.speech, {
        onEnd: () => {
          if (current !== item) return;
          if (banner.notice === 'error.tts_unavailable') setBanner({ notice: null });
          finish(item);
        },
        onError: () => {
          if (current !== item) return;
          setBanner({ notice: 'error.tts_unavailable' });
          finish(item);
        },
      });
      return;
    }
    current = null;
    pump();
  }

  function pump(): void {
    if (current) return;
    const item = queue.next();
    if (item) deliver(item);
  }

  function enqueue(item: QueueItem): PushResult {
    const result = queue.push(item, env.now());
    if (result !== 'queued') return result;
    if (item.priority === 0 && current && current.priority !== 0) interrupt();
    pump();
    return result;
  }

  function cancel(keys: readonly string[]): void {
    keys.forEach(queue.remove);
    if (last && keys.includes(last.key)) {
      last = null;
      if (!current) setBanner({ text: null });
    }
    if (current && keys.includes(current.key)) {
      interrupt();
      setBanner({ text: null });
      pump();
    }
  }

  return {
    async init(): Promise<TtsState> {
      try {
        tts = (await ports.speech.koreanAvailable()) ? 'ok' : 'unavailable';
      } catch {
        tts = 'unknown';
      }
      if (tts === 'unavailable') setBanner({ notice: 'error.tts_unavailable' });
      return tts;
    },

    emit(event: GuidanceEvent): PushResult {
      const out = EVENT_OUTPUT[event.type];
      const final = event.final ?? true;
      return enqueue({
        id: nextId++,
        key: dedupeKey(event),
        type: event.type,
        priority: out.priority,
        seq: event.seq,
        text: eventText(event),
        haptic: final ? { id: out.haptic, repeat: out.hapticRepeat } : undefined,
      });
    },

    say(
      key: string,
      text: EventText,
      haptic?: { id: HapticId; repeat?: number },
      options?: { voice: boolean },
    ): PushResult {
      return enqueue({
        id: nextId++,
        key: `INFO|${key}`,
        type: 'INFO',
        priority: 1,
        text,
        ...(haptic ? { haptic } : {}),
        ...(options ? { voice: options.voice } : {}),
      });
    },

    cancelInfo(...keys: string[]): void {
      cancel(keys.map((key) => `INFO|${key}`));
    },

    cancelEvent(event: GuidanceEvent): void {
      cancel([dedupeKey(event)]);
    },

    announceStatus(key: string, text: string): PushResult | 'skipped' {
      if (!env.screenReaderOn()) return 'skipped';
      return enqueue({
        id: nextId++,
        key: `STATUS|${key}`,
        type: 'STATUS',
        priority: 3,
        text: { screen: text, speech: text },
      });
    },

    sayLow(key: string, text: EventText): PushResult {
      if (uncertain) return 'held';
      return enqueue({ id: nextId++, key: `LOW|${key}`, type: 'INFO', priority: 3, text });
    },

    nearPulse(stage: NearStage): 'played' | 'skipped' {
      if (uncertain || !env.prefs().haptic) return 'skipped';
      const now = env.now();
      if (now - lastHapticAt < NEAR_QUIET_MS) return 'skipped';
      ports.haptics.play(NEAR_HAPTIC[stage]);
      lastHapticAt = now;
      return 'played';
    },

    replay(): void {
      if (!last) return;
      interrupt();
      deliver({ ...last, id: nextId++ });
    },

    setLocationUncertain(on: boolean): void {
      uncertain = on;
      queue.setUncertain(on);
    },

    stopAll(): void {
      queue.clear();
      last = null;
      lastHapticAt = -Infinity;
      interrupt();
      for (const timer of previewTimers) clearTimeout(timer);
      previewTimers = [];
      ports.haptics.stop();
      setBanner({ text: null });
    },

    previewVoice(text: EventText): 'announced' | 'spoken' | 'unavailable' {
      if (env.screenReaderOn()) {
        ports.announcer.announce(text.speech);
        return 'announced';
      }
      if (tts === 'unavailable') {
        setBanner({ notice: 'error.tts_unavailable' });
        return 'unavailable';
      }
      ports.speech.stop();
      ports.speech.speak(text.speech, { onEnd: () => {}, onError: () => {} });
      return 'spoken';
    },

    previewHaptics(ids: readonly HapticId[]): number {
      for (const timer of previewTimers) clearTimeout(timer);
      previewTimers = [];
      ports.haptics.stop();
      let at = 0;
      ids.forEach((id) => {
        if (at === 0) ports.haptics.play(id);
        else previewTimers.push(setTimeout(() => ports.haptics.play(id), at));
        at += hapticDurationMs(id) + PREVIEW_HAPTIC_GAP_MS;
      });
      return Math.max(0, at - PREVIEW_HAPTIC_GAP_MS);
    },

    getBanner: (): BannerState => banner,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clearNotice(): void {
      setBanner({ notice: null });
    },
    ttsState: (): TtsState => tts,
    pending: (): number => queue.size(),
  };
}
