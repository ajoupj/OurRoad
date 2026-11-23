import { ModelUnavailableError, type CatalogModel } from './catalog.ts';

export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', view as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyModelBytes(
  model: CatalogModel,
  bytes: ArrayBuffer | Uint8Array,
): Promise<Uint8Array> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.byteLength !== model.bytes) throw new ModelUnavailableError('size_mismatch', model.id);
  if ((await sha256Hex(view)) !== model.sha256) {
    throw new ModelUnavailableError('hash_mismatch', model.id);
  }
  return view;
}

export async function fetchVerifiedModel(
  model: CatalogModel,
  url: string,
  f: typeof fetch = fetch,
): Promise<Uint8Array> {
  const res = await f(url);
  if (!res.ok) throw new Error(`model download failed: ${res.status}`);
  return verifyModelBytes(model, await res.arrayBuffer());
}
