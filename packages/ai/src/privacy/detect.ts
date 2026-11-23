export type PrivacyKind = 'FACE' | 'PLATE';

export interface DetectionBox {
  kind: PrivacyKind;
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}

export interface PrivacyDetector {
  readonly name: string;
  detect(jpeg: Buffer, size: { width: number; height: number }): Promise<DetectionBox[]>;
}

export class DetectorUnavailableError extends Error {
  constructor() {
    super('privacy detector not configured');
    this.name = 'DetectorUnavailableError';
  }
}

export const unavailableDetector: PrivacyDetector = {
  name: 'none',
  detect: () => Promise.reject(new DetectorUnavailableError()),
};

export const DETECTION_MIN_SCORE = 0.3;
