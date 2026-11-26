import { expect, it } from 'vitest';
import { androidQaModels, assertVisionManifest } from './qa-model-packs.mjs';

it('accepts the three Android vision manifests with the pinned version, hash and tensors', () => {
  for (const [role, model] of Object.entries(androidQaModels.vision)) {
    expect(() =>
      assertVisionManifest(role, { model: 'model.onnx', ...model.manifest }),
    ).not.toThrow();
  }
});

it('rejects a detector whose source reports a different binary hash or tensor shape', () => {
  const manifest = { model: 'model.onnx', ...androidQaModels.vision.detector.manifest };
  expect(() =>
    assertVisionManifest('detector', { ...manifest, model_sha256: '0'.repeat(64) }),
  ).toThrow('detector: model_sha256 differs');
  expect(() => assertVisionManifest('detector', { ...manifest, input_size: [320, 320] })).toThrow(
    'detector: input_size differs',
  );
});
