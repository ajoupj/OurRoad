import { requireOptionalNativeModule } from 'expo';
import { AudioModule, requestRecordingPermissionsAsync, type AudioStream } from 'expo-audio';
import { AppState, Platform } from 'react-native';
import {
  appendSpeechPcm,
  createSpeechEndpoint,
  encodeSpeechPcm,
  hasSpeechAudio,
  PLACE_VOICE_SAMPLE_RATE,
} from './place-voice-pcm.ts';
import { hasInstalledKoreanSpeech, startSystemPlaceVoice } from './place-voice-system.ts';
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
let activeAndroid: PlaceVoiceSession | undefined;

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
  const id = `place-${Date.now()}-${++requestCounter}`;
  const samples = new Int16Array((PLACE_VOICE_LIMIT_MS * PLACE_VOICE_SAMPLE_RATE) / 1000);
  const endpoint = createSpeechEndpoint();
  let used = 0;
  let shouldFinish = false;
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
      if (!endpoint.hasSpeech && !hasSpeechAudio(recording)) return fail('no-speech');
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
        // Let the recording event finish before preparing the larger Whisper bridge payload.
        timeout = setTimeout(() => {
          if (phase === 'processing') void recognize();
        }, 0);
        callbacks.onProcessing();
      } catch {
        fail('failed');
      }
    },
    cancel() {
      close();
    },
  };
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
          if (phase !== 'starting' && phase !== 'recording') return;
          const previousUsed = used;
          used = appendSpeechPcm(samples, used, chunk);
          shouldFinish = endpoint.accept(samples, previousUsed, used) || used >= samples.length;
          if (shouldFinish && phase === 'recording') session.finish();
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
      if (shouldFinish) session.finish();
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
  activeAndroid?.cancel();
  let current: PlaceVoiceSession | undefined;
  let closed = false;
  let recording = false;

  function close(): boolean {
    if (closed) return false;
    closed = true;
    if (activeAndroid === session) activeAndroid = undefined;
    appState.remove();
    return true;
  }

  const events: PlaceVoiceCallbacks = {
    onRecording() {
      if (closed) return;
      recording = true;
      callbacks.onRecording();
    },
    onProcessing() {
      if (!closed) callbacks.onProcessing();
    },
    onResult(text) {
      if (close()) callbacks.onResult(text);
    },
    onError(reason) {
      if (close()) callbacks.onError(reason);
    },
  };

  const session: PlaceVoiceSession = {
    finish() {
      if (!closed) current?.finish();
    },
    cancel() {
      if (close()) current?.cancel();
    },
  };
  activeAndroid = session;
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'background' && recording && close()) {
      current?.cancel();
      callbacks.onError('failed');
    }
  });

  const bundled = whisper?.hasBundledModel?.() ? whisper : null;
  const startBundled = () => {
    if (bundled) current = startWhisper(bundled, events);
    else events.onError('unavailable');
  };
  void hasInstalledKoreanSpeech().then((available) => {
    if (closed) return;
    if (AppState.currentState === 'background') {
      events.onError('failed');
    } else if (available) {
      current = startSystemPlaceVoice(
        {
          ...events,
          onError(reason) {
            if (closed) return;
            if (bundled && !recording && (reason === 'unavailable' || reason === 'failed')) {
              startBundled();
            } else {
              events.onError(reason);
            }
          },
        },
        true,
      );
    } else if (__DEV__ && !bundled) {
      current = startSystemPlaceVoice(events);
    } else {
      startBundled();
    }
  });
  return session;
}
