export type PlaceVoiceError = 'permission' | 'unavailable' | 'no-speech' | 'failed';

export interface PlaceVoiceCallbacks {
  onRecording(): void;
  onProcessing(): void;
  onResult(text: string): void;
  onError(reason: PlaceVoiceError): void;
}

export interface PlaceVoiceSession {
  finish(): void;
  cancel(): void;
}

export const PLACE_VOICE_LIMIT_MS = 10_000;
