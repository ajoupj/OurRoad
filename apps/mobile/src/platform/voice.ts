import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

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

export function listenOnce(maxMs = 6000): () => void {
  let onDevice: boolean;
  try {
    onDevice = ExpoSpeechRecognitionModule.supportsOnDeviceRecognition();
  } catch {
    onDevice = false;
  }
  ExpoSpeechRecognitionModule.start({
    lang: 'ko-KR',
    interimResults: false,
    continuous: false,
    maxAlternatives: 3,
    requiresOnDeviceRecognition: onDevice,
  });
  const timer = setTimeout(() => ExpoSpeechRecognitionModule.stop(), maxMs);
  return () => {
    clearTimeout(timer);
    ExpoSpeechRecognitionModule.abort();
  };
}
