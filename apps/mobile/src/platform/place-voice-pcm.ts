import type { AudioStreamBuffer } from 'expo-audio';

export const PLACE_VOICE_SAMPLE_RATE = 16_000;

export function appendSpeechPcm(
  output: Int16Array,
  offset: number,
  { data, sampleRate, channels }: AudioStreamBuffer,
): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || channels < 1 || data.byteLength % 2 !== 0)
    return offset;
  const input = new Int16Array(data);
  if (sampleRate === PLACE_VOICE_SAMPLE_RATE && channels === 1) {
    const chunk = input.subarray(0, output.length - offset);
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
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const result: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    result.push(
      alphabet[a >> 2]! +
        alphabet[((a & 3) << 4) | (b >> 4)]! +
        (i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)]! : '=') +
        (i + 2 < bytes.length ? alphabet[c & 63]! : '='),
    );
  }
  return result.join('');
}
