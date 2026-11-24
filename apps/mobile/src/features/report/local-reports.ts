import { Directory, File, Paths } from 'expo-file-system';
import type { ReportDraft, ReportLocation } from './draft.ts';

type LocalReportMeta = {
  id: string;
  savedAt: string;
  note: string;
  location: ReportLocation | null;
};

export type LocalReport = LocalReportMeta & { photoUri: string | null };

const REPORT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const reportDirectory = () => new Directory(Paths.document, 'local-reports');

async function readReport(folder: Directory): Promise<LocalReport | null> {
  const manifest = new File(folder, 'record.json');
  if (!manifest.exists) return null;
  let record: LocalReportMeta | null;
  try {
    record = JSON.parse(await manifest.text()) as LocalReportMeta | null;
  } catch {
    return null;
  }
  if (
    !record ||
    record.id !== folder.name ||
    typeof record.note !== 'string' ||
    typeof record.savedAt !== 'string' ||
    !Number.isFinite(Date.parse(record.savedAt))
  ) {
    return null;
  }
  const location = record.location;
  const validLocation =
    location &&
    Number.isFinite(location.lat) &&
    Number.isFinite(location.lng) &&
    Number.isFinite(location.accuracy_m) &&
    (location.name === undefined || typeof location.name === 'string') &&
    (location.source === 'GNSS' || location.source === 'MAP_PICK');
  const photo = new File(folder, 'photo.jpg');
  return {
    ...record,
    location: validLocation ? location : null,
    photoUri: photo.exists ? photo.uri : null,
  };
}

export const localReports = {
  async save(draft: ReportDraft): Promise<string> {
    const { clientReportId: id, photoUri } = draft;
    if (!REPORT_ID.test(id) || !photoUri?.startsWith('file://')) {
      throw new Error('Invalid local report');
    }
    const root = reportDirectory();
    root.create({ idempotent: true, intermediates: true });
    const result = new Directory(root, id);
    if (result.exists) return id;

    const pending = new Directory(root, `pending-${id}`);
    if (pending.exists) pending.delete();
    pending.create();
    try {
      await new File(photoUri).copy(new File(pending, 'photo.jpg'));
      const record: LocalReportMeta = {
        id,
        savedAt: new Date().toISOString(),
        note: draft.note.trim().slice(0, 300),
        location: draft.location,
      };
      const manifest = new File(pending, 'record.json');
      manifest.create();
      await manifest.write(JSON.stringify(record));
      await pending.move(result);
    } catch (error) {
      if (pending.exists) pending.delete();
      throw error;
    }
    return id;
  },

  async list(): Promise<LocalReport[]> {
    const root = reportDirectory();
    if (!root.exists) return [];
    const folders = root
      .list()
      .filter((item): item is Directory => item instanceof Directory && REPORT_ID.test(item.name));
    const items = await Promise.all(folders.map(readReport));
    return items.filter((item) => item !== null).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  },

  async get(id: string): Promise<LocalReport | null> {
    if (!REPORT_ID.test(id)) return null;
    return readReport(new Directory(reportDirectory(), id));
  },

  async remove(id: string): Promise<void> {
    if (!REPORT_ID.test(id)) return;
    const folder = new Directory(reportDirectory(), id);
    if (folder.exists) folder.delete();
  },
};
