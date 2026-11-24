import {
  ExpoSpeechRecognitionModule,
  type ExpoSpeechRecognitionErrorCode,
} from 'expo-speech-recognition';

interface VoiceCallbacks {
  onResult(transcripts: string[]): void;
  onEnd(): void;
  onError(error: ExpoSpeechRecognitionErrorCode): void;
}

export function voiceAvailable(): boolean {
  try {
    return ExpoSpeechRecognitionModule.isRecognitionAvailable();
  } catch {
    return false;
  }
}

export async function voicePermission(): Promise<boolean> {
  try {
    return (await ExpoSpeechRecognitionModule.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

export function listenOnce(callbacks: VoiceCallbacks, maxMs = 6000): () => void {
  const engine = ExpoSpeechRecognitionModule;
  const subscriptions: { remove(): void }[] = [];
  let ready = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function close(): boolean {
    if (closed) return false;
    closed = true;
    clearTimeout(timer);
    for (const subscription of subscriptions) subscription.remove();
    return true;
  }

  function cancel(): void {
    if (!close()) return;
    try {
      engine.abort();
    } catch {
      // The recognizer may already have ended when the screen lost focus.
    }
  }

  let onDevice: boolean;
  try {
    onDevice = engine.supportsOnDeviceRecognition();
  } catch {
    onDevice = false;
  }

  try {
    subscriptions.push(
      engine.addListener('start', () => {
        ready = true;
      }),
    );
    subscriptions.push(
      engine.addListener('result', ({ isFinal, results }) => {
        if (ready && isFinal && close()) callbacks.onResult(results.map((r) => r.transcript));
      }),
    );
    subscriptions.push(
      engine.addListener('end', () => {
        // A previous recognition can send its final end event before this one is ready.
        if (ready && close()) callbacks.onEnd();
      }),
    );
    subscriptions.push(
      engine.addListener('error', ({ error }) => {
        if ((ready || error !== 'aborted') && close()) callbacks.onError(error);
      }),
    );
    timer = setTimeout(() => {
      if (closed) return;
      if (!ready) {
        cancel();
        callbacks.onEnd();
        return;
      }
      try {
        engine.stop();
      } catch {
        if (close()) callbacks.onError('unknown');
      }
    }, maxMs);
    engine.start({
      lang: 'ko-KR',
      interimResults: false,
      continuous: false,
      maxAlternatives: 3,
      requiresOnDeviceRecognition: onDevice,
    });
  } catch {
    if (close()) callbacks.onError('unknown');
  }

  return cancel;
}
