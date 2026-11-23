import * as Speech from 'expo-speech';
import type { SpeechPort } from '../guidance-output/output.ts';

export const SPEECH_LANGUAGE = 'ko-KR';

export function hasKoreanVoice(voices: readonly { language?: string | null }[]): boolean {
  if (voices.length === 0) return true;
  return voices.some((v) => (v.language ?? '').toLowerCase().replace('_', '-').startsWith('ko'));
}

export const SPEECH_RATE = { SLOW: 0.8, NORMAL: 1, FAST: 1.25 } as const;
let rate: number = SPEECH_RATE.NORMAL;
export function setSpeechRate(key: keyof typeof SPEECH_RATE): void {
  rate = SPEECH_RATE[key];
}
export const speechRate = (): number => rate;

export const speechPort: SpeechPort = {
  speak(text, { onEnd, onError }) {
    Speech.speak(text, {
      language: SPEECH_LANGUAGE,
      rate,
      onDone: onEnd,
      onStopped: onEnd,
      onError: () => onError(),
    });
  },
  stop() {
    void Speech.stop();
  },
  async koreanAvailable() {
    return hasKoreanVoice(await Speech.getAvailableVoicesAsync());
  },
};
