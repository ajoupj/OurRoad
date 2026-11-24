import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptModel, encryptModel } from './model-envelope.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stageRoot = path.join(
  repo,
  'apps/mobile/modules/ourroad-place-whisper/android/.bundled-models',
);
const modelBytes = 27_598_769;
const modelSha256 = 'ab31c56174eb98332972ed402ff486dd3b8c30143fc28719356aa7ee7de14470';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const [modelFile] = process.argv.slice(2);
if (!modelFile)
  throw new Error('Usage: node infra/scripts/android-whisper-model.mjs <tiny-q4_1.bin>');
assert.equal((await fs.stat(modelFile)).size, modelBytes, 'Unexpected Whisper Tiny Q4_1 file size');

function cppBytes(bytes) {
  return Array.from(bytes, (byte) => `0x${byte.toString(16).padStart(2, '0')}`).join(', ');
}

const model = await fs.readFile(modelFile);
const key = randomBytes(32);
let restored;
try {
  assert.equal(sha256(model), modelSha256, 'Unexpected Whisper Tiny Q4_1 checksum');
  const encrypted = encryptModel(model, key);
  restored = decryptModel(encrypted, key);
  assert.equal(sha256(restored), modelSha256, 'Staged Whisper model did not authenticate');
  const packId = randomBytes(16).toString('hex');
  const pack = path.join(stageRoot, packId);
  const assets = path.join(pack, 'assets/ourroad-place-whisper');
  const mask = randomBytes(key.length);
  const masked = key.map((byte, index) => byte ^ mask[index]);
  const header = `// Generated model material. The installed app contains both halves.\n#pragma once\n#include <array>\n#include <cstdint>\n\nnamespace ourroad::whisper_bundle {\ninline constexpr std::array<std::uint8_t, 32> mask{${cppBytes(mask)}};\ninline constexpr std::array<std::uint8_t, 32> masked{${cppBytes(masked)}};\n}\n`;

  await fs.mkdir(assets, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(assets, 'whisper.model'), encrypted, { flag: 'wx' }),
    fs.writeFile(
      path.join(assets, 'model.json'),
      JSON.stringify({ packId, modelBytes, modelSha256 }) + '\n',
      { flag: 'wx' },
    ),
    fs.writeFile(path.join(pack, 'WhisperModelMaterial.hpp'), header, { flag: 'wx' }),
  ]);
  const temporaryPointer = path.join(stageRoot, `${packId}.tmp`);
  await fs.writeFile(temporaryPointer, `${packId}\n`, { flag: 'wx' });
  await fs.rename(temporaryPointer, path.join(stageRoot, 'active-pack.txt'));
  console.log(`Staged bundled Whisper Tiny Q4_1 (${encrypted.length} bytes, ORRMOD01).`);
} finally {
  key.fill(0);
  model.fill(0);
  restored?.fill(0);
}
