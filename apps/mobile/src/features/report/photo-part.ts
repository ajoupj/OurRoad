import { Directory, File, Paths } from 'expo-file-system';

export async function appendPhoto(form: FormData, uri: string): Promise<void> {
  form.append('photo', { uri, name: 'photo.jpg', type: 'image/jpeg' } as unknown as Blob);
}

export async function saveOutboxPhoto(id: string, uri: string): Promise<string> {
  const dir = new Directory(Paths.document, 'outbox');
  if (!dir.exists) dir.create({ intermediates: true });
  const dest = new File(dir, `${id}.jpg`);
  if (!dest.exists) await new File(uri).copy(dest);
  return dest.uri;
}

export async function deleteOutboxPhoto(uri: string): Promise<void> {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    /* 무시 */
  }
}
