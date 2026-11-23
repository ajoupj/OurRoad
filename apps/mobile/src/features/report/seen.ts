import type { MyReportsResponse } from '@modu/contracts';
import { secureStore, STORAGE_KEYS, type KeyValueStore } from '../../platform/storage.ts';

type Item = MyReportsResponse['items'][number];
export type SeenMap = Record<string, string>;

export const signature = (r: Pick<Item, 'status' | 'issue_status'>): string =>
  `${r.status}|${r.issue_status ?? ''}`;

export type ReportNews = 'resolved' | 'changed' | null;

export function newsOf(r: Item, seen: SeenMap): ReportNews {
  const before = seen[r.report_id];
  if (before === undefined || before === signature(r)) return null;
  return r.issue_status === 'RESOLVED' ? 'resolved' : 'changed';
}

export async function loadSeen(store: KeyValueStore = secureStore): Promise<SeenMap> {
  try {
    const raw = await store.get(STORAGE_KEYS.reportsSeen);
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

export async function saveSeen(items: readonly Item[], store: KeyValueStore = secureStore) {
  const next: SeenMap = Object.fromEntries(items.map((r) => [r.report_id, signature(r)]));
  await store.set(STORAGE_KEYS.reportsSeen, JSON.stringify(next));
}
