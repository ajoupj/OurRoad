import { startSystemPlaceVoice } from './place-voice-system.ts';
import type { PlaceVoiceCallbacks, PlaceVoiceSession } from './place-voice.types.ts';

type Policy = { allowsFeature(feature: string): boolean };

export function startPlaceVoice(callbacks: PlaceVoiceCallbacks): PlaceVoiceSession {
  const page = globalThis.document as
    { permissionsPolicy?: Policy; featurePolicy?: Policy } | undefined;
  const policy = page?.permissionsPolicy ?? page?.featurePolicy;
  if (policy?.allowsFeature('microphone') === false) {
    callbacks.onError('unavailable');
    return { finish: () => undefined, cancel: () => undefined };
  }
  return startSystemPlaceVoice(callbacks);
}
