import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import androidQaModels from '../../../engines/models/android-qa.json' with { type: 'json' };
import { ROOT, isMain } from '../shared/workspace.mjs';

export { androidQaModels };

const modules = join(ROOT, 'apps/mobile/modules');
export const visionStageRoot = join(modules, 'ourroad-vision/android/.qa-models');
export const whisperStageRoot = join(modules, 'ourroad-place-whisper/android/.bundled-models');
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

export function assertVisionManifest(role, manifest) {
  const pinned = androidQaModels.vision[role].manifest;
  assert.equal(manifest.model, 'model.onnx', `${role}: an ONNX source manifest is required.`);
  for (const [field, expected] of Object.entries(pinned)) {
    assert.deepEqual(manifest[field], expected, `${role}: ${field} differs from android-qa.json.`);
  }
}

function activePack(root, idPattern) {
  const packId = readFileSync(join(root, 'active-pack.txt'), 'utf8').trim();
  assert.match(packId, idPattern, 'The staged model pack ID is invalid.');
  return { directory: join(root, packId), packId };
}

function verifyEnvelope(file, plaintextBytes, encryptedSha256) {
  const bytes = readFileSync(file);
  assert.equal(bytes.length, plaintextBytes + 36, `${file}: encrypted model size differs.`);
  assert.equal(
    bytes.subarray(0, 8).toString('ascii'),
    'ORRMOD01',
    `${file}: invalid model format.`,
  );
  if (encryptedSha256 !== undefined) {
    assert.match(encryptedSha256, /^[a-f0-9]{64}$/, `${file}: invalid encrypted model hash.`);
    assert.equal(sha256(bytes), encryptedSha256, `${file}: encrypted model hash differs.`);
  }
}

export function verifyStagedAndroidModels() {
  try {
    const { directory, packId } = activePack(visionStageRoot, /^[a-f0-9]{64}$/);
    const assets = join(directory, 'assets/ourroad-vision');
    const pack = json(join(assets, 'pack.json'));
    assert.equal(pack.version, 1, 'Unsupported vision model pack version.');
    assert.equal(pack.packId, packId, 'The vision model pack IDs differ.');
    assert.equal(pack.keyDelivery, 'offline-native', 'Unexpected vision model key delivery.');
    assert.deepEqual(
      Object.keys(pack.roles).sort(),
      Object.keys(androidQaModels.vision).sort(),
      'The vision model pack roles differ from android-qa.json.',
    );
    const header = readFileSync(join(directory, 'OurRoadOfflineModelKeys.hpp'), 'utf8');
    assert.ok(header.includes(`packId = "${packId}";`), 'The vision model key header IDs differ.');
    for (const [role, model] of Object.entries(androidQaModels.vision)) {
      const descriptor = pack.roles[role];
      const manifest = `${role}.json`;
      const file = `${role}.model`;
      assert.equal(descriptor.manifest, manifest, `${role}: unexpected model manifest name.`);
      assert.equal(descriptor.file, file, `${role}: unexpected model asset name.`);
      assert.equal(descriptor.id, model.manifest.id, `${role}: unexpected model ID.`);
      assert.equal(
        descriptor.precision,
        model.manifest.precision,
        `${role}: unexpected precision.`,
      );
      assert.equal(descriptor.modelBytes, model.modelBytes, `${role}: unexpected model size.`);
      assert.equal(
        descriptor.modelSha256,
        model.manifest.model_sha256,
        `${role}: unexpected model hash.`,
      );
      assertVisionManifest(role, json(join(assets, manifest)));
      assert.equal(
        typeof descriptor.encryptedSha256,
        'string',
        `${role}: missing encrypted model hash.`,
      );
      verifyEnvelope(join(assets, file), model.modelBytes, descriptor.encryptedSha256);
    }
  } catch (error) {
    throw new Error(`Vision model pack: ${error.message} Re-stage with android-vision-qa.mjs.`, {
      cause: error,
    });
  }

  try {
    const { directory, packId } = activePack(whisperStageRoot, /^[a-f0-9]{32}$/);
    const assets = join(directory, 'assets/ourroad-place-whisper');
    const meta = json(join(assets, 'model.json'));
    const model = androidQaModels.whisper;
    assert.equal(meta.packId, packId, 'The Whisper model pack IDs differ.');
    assert.equal(meta.modelBytes, model.modelBytes, 'Unexpected Whisper model size.');
    assert.equal(meta.modelSha256, model.modelSha256, 'Unexpected Whisper model hash.');
    assert.ok(
      statSync(join(directory, 'WhisperModelMaterial.hpp')).isFile(),
      'Missing Whisper key header.',
    );
    // Existing staged packs predate the encrypted checksum. The device still authenticates them.
    if (meta.encryptedSha256 !== undefined) {
      assert.equal(meta.id, model.id, 'Unexpected Whisper model ID.');
      assert.equal(meta.version, model.version, 'Unexpected Whisper model version.');
    }
    verifyEnvelope(join(assets, 'whisper.model'), model.modelBytes, meta.encryptedSha256);
  } catch (error) {
    throw new Error(
      `Whisper model pack: ${error.message} Re-stage with android-whisper-model.mjs.`,
      { cause: error },
    );
  }
}

if (isMain(import.meta.url)) {
  try {
    verifyStagedAndroidModels();
    console.log('Android QA model packs match engines/models/android-qa.json.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
