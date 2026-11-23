export const ORRMOD_MAGIC = 'ORRMOD01';

export class ModelOpenError extends Error {
  readonly reason:
    'not_orrmod01' | 'bad_key' | 'decrypt_failed' | 'plain_size_mismatch' | 'plain_hash_mismatch';
  constructor(reason: ModelOpenError['reason']) {
    super(`model open failed: ${reason}`);
    this.name = 'ModelOpenError';
    this.reason = reason;
  }
}

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

function b64(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export async function openOrrmod(
  enc: Uint8Array,
  keyB64: string,
  expect: { plaintext_sha256: string; plaintext_bytes: number },
): Promise<Uint8Array> {
  const magic = enc.slice(0, 8);
  if (enc.length <= 36 || String.fromCharCode(...magic) !== ORRMOD_MAGIC)
    throw new ModelOpenError('not_orrmod01');
  const raw = b64(keyB64);
  if (raw.length !== 32) throw new ModelOpenError('bad_key');
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  raw.fill(0);
  const body = enc.subarray(36);
  const ct = new Uint8Array(body.length + 16);
  ct.set(body, 0);
  ct.set(enc.subarray(20, 36), body.length);
  let plain: Uint8Array<ArrayBuffer>;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: enc.slice(8, 20), additionalData: magic, tagLength: 128 },
        key,
        ct,
      ),
    );
  } catch {
    throw new ModelOpenError('decrypt_failed');
  } finally {
    ct.fill(0);
  }
  if (plain.byteLength !== expect.plaintext_bytes) {
    plain.fill(0);
    throw new ModelOpenError('plain_size_mismatch');
  }
  if (hex(await crypto.subtle.digest('SHA-256', plain)) !== expect.plaintext_sha256) {
    plain.fill(0);
    throw new ModelOpenError('plain_hash_mismatch');
  }
  return plain;
}
