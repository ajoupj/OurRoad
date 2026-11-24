import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { Platform } from 'react-native';
import {
  PLACE_VOICE_LIMIT_MS,
  type PlaceVoiceCallbacks,
  type PlaceVoiceError,
  type PlaceVoiceSession,
} from './place-voice.types.ts';

type Phase = 'starting' | 'recording' | 'processing' | 'closed';
const KOREAN_LOCALE = 'ko-KR';
const INSTALLED_LOCALES_TIMEOUT_MS = 1_000;
const LATE_FINAL_GRACE_MS = 350;
const RESULT_TIMEOUT_MS = 8_000;
let active: PlaceVoiceSession | undefined;

export async function hasInstalledKoreanSpeech(): Promise<boolean> {
  const engine = ExpoSpeechRecognitionModule;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!engine.supportsOnDeviceRecognition()) return false;
    return await Promise.race([
      engine
        .getSupportedLocales({})
        .then(({ installedLocales }) =>
          installedLocales.some((locale) => /^(?:ko|ko[-_]kr)$/i.test(locale)),
        ),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), INSTALLED_LOCALES_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function startSystemPlaceVoice(
  callbacks: PlaceVoiceCallbacks,
  onDevice = false,
): PlaceVoiceSession {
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
          const text = results.find(({ transcript }) => transcript.trim())?.transcript.trim();
          if (!text) fail('no-speech');
          else if (close()) callbacks.onResult(text);
        }),
        engine.addListener('error', ({ error }) => {
          if (error === 'not-allowed' || error === 'service-not-allowed') fail('permission');
          else if (error === 'language-not-supported') fail('unavailable');
          else fail(error === 'no-speech' ? 'no-speech' : 'failed');
        }),
        engine.addListener('end', () => {
          process();
          clearTimeout(timer);
          timer = setTimeout(() => fail('no-speech'), LATE_FINAL_GRACE_MS);
        }),
      );
      started = true;
      timer = setTimeout(() => fail('failed'), onDevice ? 6_000 : 30_000);
      engine.start({
        lang: KOREAN_LOCALE,
        continuous: false,
        interimResults: false,
        ...(onDevice ? { requiresOnDeviceRecognition: true } : {}),
      });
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
