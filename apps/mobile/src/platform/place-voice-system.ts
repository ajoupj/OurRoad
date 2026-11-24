import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { Platform } from 'react-native';
import {
  PLACE_VOICE_LIMIT_MS,
  type PlaceVoiceCallbacks,
  type PlaceVoiceError,
  type PlaceVoiceSession,
} from './place-voice.types.ts';

type Phase = 'starting' | 'recording' | 'processing' | 'closed';
const RESULT_TIMEOUT_MS = 8_000;
let active: PlaceVoiceSession | undefined;

export function startSystemPlaceVoice(callbacks: PlaceVoiceCallbacks): PlaceVoiceSession {
  active?.cancel();
  const engine = ExpoSpeechRecognitionModule;
  const subscriptions: { remove(): void }[] = [];
  let phase: Phase = 'starting';
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function close(): boolean {
    if (phase === 'closed') return false;
    phase = 'closed';
    clearTimeout(timer);
    for (const subscription of subscriptions) subscription.remove();
    if (active === session) active = undefined;
    return true;
  }

  function abort(): void {
    if (!started) return;
    try {
      engine.abort();
    } catch {
      // The system may already have ended recognition.
    }
  }

  function fail(reason: PlaceVoiceError): void {
    if (!close()) return;
    abort();
    callbacks.onError(reason);
  }

  function process(): void {
    if (phase !== 'recording') return;
    phase = 'processing';
    clearTimeout(timer);
    timer = setTimeout(() => fail('no-speech'), RESULT_TIMEOUT_MS);
    callbacks.onProcessing();
  }

  const session: PlaceVoiceSession = {
    finish() {
      if (phase !== 'recording') return;
      process();
      try {
        engine.stop();
      } catch {
        fail('failed');
      }
    },
    cancel() {
      if (close()) abort();
    },
  };
  active = session;

  const recognize = () => {
    if (phase === 'closed') return;
    try {
      subscriptions.push(
        engine.addListener('start', () => {
          if (phase !== 'starting') return;
          phase = 'recording';
          clearTimeout(timer);
          timer = setTimeout(session.finish, PLACE_VOICE_LIMIT_MS);
          callbacks.onRecording();
        }),
        engine.addListener('audioend', process),
        engine.addListener('result', ({ results, isFinal }) => {
          if (!isFinal) return;
          const text = results[0]?.transcript.trim();
          if (!text) fail('no-speech');
          else if (close()) callbacks.onResult(text);
        }),
        engine.addListener('error', ({ error }) => {
          if (error === 'not-allowed' || error === 'service-not-allowed') fail('permission');
          else if (error === 'language-not-supported') fail('unavailable');
          else fail(error === 'no-speech' ? 'no-speech' : 'failed');
        }),
        engine.addListener('end', () => fail('no-speech')),
      );
      started = true;
      timer = setTimeout(() => fail('failed'), 30_000);
      engine.start({ lang: 'ko-KR', continuous: false, interimResults: false });
    } catch {
      fail('failed');
    }
  };

  try {
    if (!engine.isRecognitionAvailable()) queueMicrotask(() => fail('unavailable'));
    else if (Platform.OS === 'web') recognize();
    else {
      void engine.requestPermissionsAsync().then(
        ({ granted }) => (granted ? recognize() : fail('permission')),
        () => fail('permission'),
      );
    }
  } catch {
    queueMicrotask(() => fail('unavailable'));
  }

  return session;
}
