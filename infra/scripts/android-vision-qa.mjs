import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptModel, encryptModel } from './model-envelope.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stageRoot = path.join(repo, 'apps/mobile/modules/ourroad-vision/android/.qa-models');
const [command, aiRootArg] = process.argv.slice(2);
if (command !== 'stage' || !aiRootArg) {
  throw new Error('Usage: node infra/scripts/android-vision-qa.mjs stage <OurRoadAI directory>');
}
const aiRoot = await fs.realpath(aiRootArg);
const modelDirectory = path.join(aiRoot, 'mobility-ai/models/onnx');
const models = {
  detector: { kind: 'nanodet', directory: 'nanodet-plus-m15-bus-route-640-app-int8-weights-fp32' },
  recognizer: { kind: 'ctc', directory: 'ppocrv6-tiny-rec-int8-weights-fp32' },
  landcover: {
    kind: 'segmentation',
    directory: 'unet-convnext-femto-mobile384-depth4-tree3-aihub304-int8-weights-fp32',
  },
};
const busOptions = {
  confidenceThreshold: 0.4738057255744934,
  recognitionThreshold: 0.8,
  nmsThreshold: 0.45,
  maxDetections: 6,
  cropPaddingRatio: 0.08,
  routeClassIds: [0],
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
const manifestKeys = [
  'version',
  'id',
  'kind',
  'model',
  'precision',
  'model_sha256',
  'input_name',
  'input_size',
  'output_names',
  'labels',
  'inference_tile_size',
  'dynamic_spatial',
  'input_divisor',
  'nano_reg_max',
  'nano_strides',
  'mean',
  'std',
  'dynamic_width',
  'max_input_width',
  'postprocessing',
  'input_channels',
  'input_color',
  'normalization',
  'class_korean_names',
  'output_label_values',
  'palette_rgb',
];

function within(root, file) {
  const relative = path.relative(root, file);
  assert.ok(
    relative &&
      !path.isAbsolute(relative) &&
      relative !== '..' &&
      !relative.startsWith('..' + path.sep),
  );
  return file;
}

async function publish(destination, bytes) {
  const pending = destination + '.' + randomBytes(6).toString('hex') + '.tmp';
  await fs.writeFile(pending, bytes, { flag: 'wx' });
  await fs.rename(pending, destination);
}

function byteLiterals(bytes) {
  return `{${Array.from(bytes, (byte) => `0x${byte.toString(16).padStart(2, '0')}`).join(', ')}}`;
}

function maskKey(role, key) {
  const mask = randomBytes(key.length);
  const masked = Buffer.from(key);
  for (let index = 0; index < key.length; index++) masked[index] ^= mask[index];
  return `    {"${role}", ${byteLiterals(mask)}, ${byteLiterals(masked)}}`;
}

function keyHeader(packId, entries) {
  return `// Local QA build input. This masking is not a security boundary.\n#pragma once\n#include <array>\n#include <cstdint>\n#include <string_view>\n\nnamespace ourroad::expo::offline {\ninline constexpr std::string_view packId = "${packId}";\nusing KeyBytes = std::array<std::uint8_t, 32>;\nstruct KeyMaterial { std::string_view role; KeyBytes mask; KeyBytes masked; };\ninline const std::array<KeyMaterial, ${entries.length}> materials{{\n${entries.join(',\n')}\n}};\n} // namespace ourroad::expo::offline\n`;
}

async function stage() {
  const packId = randomBytes(32).toString('hex');
  const packRoot = path.join(stageRoot, packId);
  const assetRoot = path.join(packRoot, 'assets/ourroad-vision');
  const pack = {
    version: 1,
    packId,
    keyDelivery: 'offline-native',
    roles: {},
    busOptions,
  };
  const staged = new Map();
  const entries = [];
  for (const [role, model] of Object.entries(models)) {
    const manifestPath = within(
      aiRoot,
      await fs.realpath(path.join(modelDirectory, model.directory, 'model.json')),
    );
    const source = await json(manifestPath);
    assert.equal(source.model, 'model.onnx');
    assert.equal(source.kind, model.kind);
    const bytes = await fs.readFile(
      within(aiRoot, await fs.realpath(path.join(path.dirname(manifestPath), source.model))),
    );
    const key = randomBytes(32);
    let restored;
    try {
      assert.equal(hash(bytes), source.model_sha256, `${role}: model hash mismatch`);
      const ciphertext = encryptModel(bytes, key);
      restored = decryptModel(ciphertext, key);
      assert.equal(hash(restored), source.model_sha256);
      const altered = Buffer.from(ciphertext);
      altered[altered.length - 1] ^= 1;
      assert.throws(() => decryptModel(altered, key));
      entries.push(maskKey(role, key));
      const manifest = Object.fromEntries(
        manifestKeys.filter((key) => Object.hasOwn(source, key)).map((key) => [key, source[key]]),
      );
      const descriptor = {
        id: source.id,
        precision: source.precision ?? 'FP32',
        manifest: `${role}.json`,
        file: `${role}.model`,
        modelBytes: bytes.length,
        modelSha256: source.model_sha256,
        encryptedSha256: hash(ciphertext),
      };
      staged.set(descriptor.file, ciphertext);
      staged.set(descriptor.manifest, Buffer.from(JSON.stringify(manifest) + '\n'));
      pack.roles[role] = descriptor;
    } finally {
      key.fill(0);
      restored?.fill(0);
      bytes.fill(0);
    }
  }
  await fs.mkdir(assetRoot, { recursive: true });
  for (const [name, bytes] of staged)
    await fs.writeFile(path.join(assetRoot, name), bytes, { flag: 'wx' });
  await fs.writeFile(path.join(assetRoot, 'pack.json'), JSON.stringify(pack, null, 2) + '\n', {
    flag: 'wx',
  });
  await fs.writeFile(
    path.join(packRoot, 'OurRoadOfflineModelKeys.hpp'),
    keyHeader(packId, entries),
    { flag: 'wx' },
  );
  await publish(path.join(stageRoot, 'active-pack.txt'), `${packId}\n`);
  console.log(JSON.stringify({ assetRoot, packId, models: pack.roles }, null, 2));
}

await stage();
