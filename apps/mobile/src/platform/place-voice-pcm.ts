import type { AudioStreamBuffer } from 'expo-audio';

export const PLACE_VOICE_SAMPLE_RATE = 16_000;

const FRAME_SAMPLES = PLACE_VOICE_SAMPLE_RATE / 50;
const SPEECH_START_FRAMES = 8;
const START_GAP_FRAMES = 5;
const QUIET_END_FRAMES = 45;
const STEADY_NOISE_FRAMES = 12;
const MIN_NOISE_LEVEL = 24;
const BASE64_ALPHABET = Uint8Array.from(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
  (character) => character.charCodeAt(0),
);
const BASE64_PAD = '='.charCodeAt(0);

export function createSpeechEndpoint() {
  let frameCount = 0;
  let sum = 0;
  let squares = 0;
  let noiseLevel = MIN_NOISE_LEVEL;
  let previousLevel = 0;
  let steadyFrames = 0;
  let speechFrames = 0;
  let gapFrames = 0;
  let varied = false;
  let heardSpeech = false;
  let quietFrames = 0;
  let audibleFrames = 0;
  let ended = false;

  function inspectFrame(level: number): void {
    if (heardSpeech) {
      if (level >= Math.max(40, noiseLevel * 1.65)) {
        // An isolated click or other short noise should not restart the pause.
        if (++audibleFrames >= 2) quietFrames = 0;
      } else {
        audibleFrames = 0;
        if (++quietFrames >= QUIET_END_FRAMES) ended = true;
      }
      return;
    }

    const threshold = Math.max(56, noiseLevel * 2.6);
    const strong = level >= threshold;
    const changed = Math.abs(level - previousLevel) >= Math.max(12, previousLevel * 0.16);
    steadyFrames = changed ? 0 : steadyFrames + 1;

    if (strong && steadyFrames < STEADY_NOISE_FRAMES) {
      // Require modulation within the candidate, so a steady fan does not count as speech.
      varied ||= speechFrames > 0 && changed;
      gapFrames = 0;
      if (++speechFrames >= SPEECH_START_FRAMES && varied) heardSpeech = true;
    } else {
      if (++gapFrames >= START_GAP_FRAMES) {
        speechFrames = 0;
        varied = false;
      }
      if (strong) {
        noiseLevel = Math.max(noiseLevel, level * 0.65);
      } else {
        const weight = level < noiseLevel ? 0.2 : 0.04;
        noiseLevel = Math.max(MIN_NOISE_LEVEL, noiseLevel + (level - noiseLevel) * weight);
      }
    }
    previousLevel = level;
  }

  return {
    get hasSpeech(): boolean {
      return heardSpeech;
    },
    accept(samples: Int16Array, start = 0, end = samples.length): boolean {
      for (let i = start; i < end && !ended; i++) {
        const sample = samples[i]!;
        sum += sample;
        squares += sample * sample;
        if (++frameCount < FRAME_SAMPLES) continue;

        const mean = sum / FRAME_SAMPLES;
        const level = Math.sqrt(Math.max(0, squares / FRAME_SAMPLES - mean * mean));
        inspectFrame(level);
        frameCount = 0;
        sum = 0;
        squares = 0;
      }
      return ended;
    },
  };
}

export function appendSpeechPcm(
  output: Int16Array,
  offset: number,
  { data, sampleRate, channels }: AudioStreamBuffer,
): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || channels < 1 || data.byteLength % 2 !== 0)
    return offset;
  const input = new Int16Array(data);
  if (sampleRate === PLACE_VOICE_SAMPLE_RATE && channels === 1) {
    const remaining = output.length - offset;
    const chunk = input.length <= remaining ? input : input.subarray(0, remaining);
    output.set(chunk, offset);
    return offset + chunk.length;
  }
  const frames = Math.floor(input.length / channels);
  const step = sampleRate / PLACE_VOICE_SAMPLE_RATE;
  const count = Math.min(Math.floor(frames / step), output.length - offset);

  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(frames, Math.max(start + 1, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = start * channels; j < end * channels; j++) sum += input[j]!;
    output[offset + i] = Math.round(sum / ((end - start) * channels));
  }
  return offset + count;
}

export function hasSpeechAudio(samples: Int16Array): boolean {
  if (samples.length < PLACE_VOICE_SAMPLE_RATE / 5) return false;
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return energy >= samples.length * 32 ** 2;
}

export function encodeSpeechPcm(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  const encoded = new Uint8Array(Math.ceil(bytes.length / 3) * 4);
  let output = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    encoded[output++] = BASE64_ALPHABET[a >> 2]!;
    encoded[output++] = BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)]!;
    encoded[output++] =
      i + 1 < bytes.length ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)]! : BASE64_PAD;
    encoded[output++] = i + 2 < bytes.length ? BASE64_ALPHABET[c & 63]! : BASE64_PAD;
  }
  if (typeof TextDecoder === 'function') return new TextDecoder().decode(encoded);

  const result: string[] = [];
  for (let i = 0; i < encoded.length; i += 4096) {
    result.push(String.fromCharCode(...encoded.subarray(i, i + 4096)));
  }
  return result.join('');
}
