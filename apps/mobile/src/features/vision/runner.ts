import type { DeviceAiHint } from '@modu/contracts';

export interface VisionRunner {
  analyze(photoUri: string): Promise<DeviceAiHint>;
}

let current: VisionRunner | null = null;

export function setVisionRunner(runner: VisionRunner | null): void {
  current = runner;
}

export async function analyzePhoto(photoUri: string): Promise<DeviceAiHint | null> {
  if (!current) return null;
  try {
    return await current.analyze(photoUri);
  } catch {
    return null;
  }
}
