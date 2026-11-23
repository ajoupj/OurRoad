const PHOTO_DB = 'modu.report.outbox';
const PHOTO_STORE = 'photos';
const OUTBOX_URI = 'outbox-photo:';

function openPhotos(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PHOTO_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(PHOTO_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withPhotos<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openPhotos();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(PHOTO_STORE, mode);
      const request = operation(transaction.objectStore(PHOTO_STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('Photo transaction aborted'));
    });
  } finally {
    db.close();
  }
}

async function readLocalPhoto(uri: string): Promise<Blob> {
  if (!/^(data:image\/|blob:)/.test(uri))
    throw new Error('photo uri must be a local data or blob url');
  const response = await fetch(uri);
  if (!response.ok) throw new Error('Report photo could not be read');
  return response.blob();
}

export async function appendPhoto(form: FormData, uri: string): Promise<void> {
  const blob = uri.startsWith(OUTBOX_URI)
    ? await withPhotos<Blob | undefined>('readonly', (store) => store.get(uri))
    : await readLocalPhoto(uri);
  if (!blob) throw new Error('Outbox photo missing');
  form.append('photo', blob, 'photo.jpg');
}

export async function saveOutboxPhoto(id: string, uri: string): Promise<string> {
  const key = `${OUTBOX_URI}${id}`;
  const photo = await readLocalPhoto(uri);
  await withPhotos('readwrite', (store) => store.put(photo, key));
  return key;
}

export async function deleteOutboxPhoto(uri: string): Promise<void> {
  if (!uri.startsWith(OUTBOX_URI)) return;
  try {
    await withPhotos('readwrite', (store) => store.delete(uri));
  } catch {
    /* 무시 */
  }
}
