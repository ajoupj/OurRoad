import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('ORRMOD01', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const TAG_OFFSET = MAGIC.length + NONCE_BYTES;
const CIPHERTEXT_OFFSET = TAG_OFFSET + TAG_BYTES;
const MAX_ENVELOPE_BYTES = 64 * 1024 * 1024;

export function encryptModel(bytes, key) {
  if (
    !Buffer.isBuffer(key) ||
    key.length !== 32 ||
    !(bytes instanceof Uint8Array) ||
    !bytes.length
  ) {
    throw new Error('A nonempty model and a 32-byte model key are required.');
  }

  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(MAGIC);
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), ciphertext]);
}

export function decryptModel(bytes, key) {
  if (
    !Buffer.isBuffer(key) ||
    key.length !== 32 ||
    !(bytes instanceof Uint8Array) ||
    bytes.length <= CIPHERTEXT_OFFSET ||
    bytes.length > MAX_ENVELOPE_BYTES ||
    !Buffer.from(bytes.subarray(0, MAGIC.length)).equals(MAGIC)
  ) {
    throw new Error('The encrypted model format is invalid.');
  }

  const nonce = bytes.subarray(MAGIC.length, TAG_OFFSET);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(bytes.subarray(TAG_OFFSET, CIPHERTEXT_OFFSET));

  let chunk;
  let tail;
  try {
    chunk = decipher.update(bytes.subarray(CIPHERTEXT_OFFSET));
    tail = decipher.final();
    return Buffer.concat([chunk, tail]);
  } finally {
    chunk?.fill(0);
    tail?.fill(0);
  }
}
