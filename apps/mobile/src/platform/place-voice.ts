import { requireOptionalNativeModule } from 'expo';
import { AudioModule, requestRecordingPermissionsAsync, type AudioStream } from 'expo-audio';
import { AppState, Platform } from 'react-native';
import {
  appendSpeechPcm,
  encodeSpeechPcm,
  hasSpeechAudio,
  PLACE_VOICE_SAMPLE_RATE,
} from './place-voice-pcm.ts';
import { startSystemPlaceVoice } from './place-voice-system.ts';
import {
  PLACE_VOICE_LIMIT_MS,
  type PlaceVoiceCallbacks,
  type PlaceVoiceError,
  type PlaceVoiceSession,
} from './place-voice.types.ts';

interface NativeWhisper {
  hasBundledModel(): boolean;
  transcribeAsync(id: string, pcm16Base64: string): Promise<string>;
  cancel(id: string): void;
}

const whisper =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<NativeWhisper>('OurRoadPlaceWhisper')
    : null;
let requestCounter = 0;
let active: PlaceVoiceSession | undefined;

type Phase = 'permission' | 'starting' | 'recording' | 'processing' | 'closed';
type Capture = { stream: AudioStream; removeListeners(): void };

function disposeCapture({ stream, removeListeners }: Capture): void {
  removeListeners();
  try {
    stream.stop();
  } catch {
    // A stopped recorder may already have released the microphone.
  } finally {
    stream.release();
  }
}

function startWhisper(engine: NativeWhisper, callbacks: PlaceVoiceCallbacks): PlaceVoiceSession {
  active?.cancel();
  const id = `place-${Date.now()}-${++requestCounter}`;
  const samples = new Int16Array((PLACE_VOICE_LIMIT_MS * PLACE_VOICE_SAMPLE_RATE) / 1000);
  let used = 0;
  let phase: Phase = 'permission';
  let capture: Capture | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending = false;

  function stopCapture(): void {
    clearTimeout(timeout);
    const current = capture;
    capture = undefined;
    if (current) disposeCapture(current);
  }

  function close(): boolean {
    if (phase === 'closed') return false;
    phase = 'closed';
    if (active === session) active = undefined;
    appState.remove();
    if (pending) engine.cancel(id);
    stopCapture();
    samples.fill(0);
    return true;
  }

  function fail(reason: PlaceVoiceError): void {
    if (close()) callbacks.onError(reason);
  }

  async function recognize(): Promise<void> {
    try {
      const recording = samples.subarray(0, used);
      if (!hasSpeechAudio(recording)) return fail('no-speech');
      const pcm = encodeSpeechPcm(recording);
      recording.fill(0);
      pending = true;
      const text = (await engine.transcribeAsync(id, pcm)).trim();
      pending = false;
      if (!text) fail('no-speech');
      else if (close()) callbacks.onResult(text);
    } catch (error) {
      pending = false;
      fail(
        typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'E_WHISPER_MODEL_UNAVAILABLE'
          ? 'unavailable'
          : 'failed',
      );
    }
  }

  const session: PlaceVoiceSession = {
    finish() {
      if (phase !== 'recording') return;
      phase = 'processing';
      try {
        stopCapture();
        callbacks.onProcessing();
        void recognize();
      } catch {
        fail('failed');
      }
    },
    cancel() {
      close();
    },
  };
  active = session;
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'background' && phase !== 'permission') fail('failed');
  });

  void (async () => {
    let opening: Capture | undefined;
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (phase !== 'permission') return;
      if (!granted) return fail('permission');
      if (AppState.currentState === 'background') return fail('failed');
      phase = 'starting';
      const stream = new AudioModule.AudioStream({
        sampleRate: PLACE_VOICE_SAMPLE_RATE,
        channels: 1,
        encoding: 'int16',
      });
      const subscriptions: { remove(): void }[] = [];
      opening = {
        stream,
        removeListeners: () => {
          for (const subscription of subscriptions) subscription.remove();
        },
      };
      subscriptions.push(
        stream.addListener('audioStreamBuffer', (chunk) => {
          if (phase !== 'recording') return;
          used = appendSpeechPcm(samples, used, chunk);
          if (used >= samples.length) session.finish();
        }),
      );
      subscriptions.push(
        stream.addListener('audioStreamStatus', ({ isStreaming }) => {
          if (!isStreaming && phase === 'recording') session.finish();
        }),
      );
      await stream.start();
      if (phase !== 'starting') return;
      capture = opening;
      opening = undefined;
      phase = 'recording';
      timeout = setTimeout(session.finish, PLACE_VOICE_LIMIT_MS);
      callbacks.onRecording();
    } catch {
      fail('failed');
    } finally {
      if (opening) disposeCapture(opening);
    }
  })();

  return session;
}

export function startPlaceVoice(callbacks: PlaceVoiceCallbacks): PlaceVoiceSession {
  if (Platform.OS !== 'android') return startSystemPlaceVoice(callbacks);
  if (whisper?.hasBundledModel?.()) return startWhisper(whisper, callbacks);
  if (__DEV__) return startSystemPlaceVoice(callbacks);
  let cancelled = false;
  queueMicrotask(() => {
    if (!cancelled) callbacks.onError('unavailable');
  });
  return {
    finish() {},
    cancel() {
      cancelled = true;
    },
  };
}
