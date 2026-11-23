import { ReportMeta } from '@modu/contracts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ApiClient } from '../../api/client.ts';
import { deleteOutboxPhoto, saveOutboxPhoto } from './photo-part.ts';
import { sendReport, type SendResult } from './submit.ts';

export const OUTBOX_KEY = 'report.outbox';
export const OUTBOX_TTL_MS = 24 * 60 * 60 * 1000;

export interface OutboxEntry {
  meta: ReportMeta;
  photo: string;
  created_at: string;
  last_error: SendResult['kind'] | null;
}

async function read(): Promise<OutboxEntry[]> {
  try {
    const raw = JSON.parse((await AsyncStorage.getItem(OUTBOX_KEY)) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (e): e is OutboxEntry =>
        !!e &&
        typeof e === 'object' &&
        ReportMeta.safeParse((e as OutboxEntry).meta).success &&
        typeof (e as OutboxEntry).photo === 'string',
    );
  } catch {
    return [];
  }
}

const write = (items: OutboxEntry[]) => AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify(items));

let pendingWrite = Promise.resolve();

function queueWrite<T>(update: () => Promise<T>): Promise<T> {
  const result = pendingWrite.then(update);
  pendingWrite = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

const addedListeners = new Set<() => void>();
let flushing: Promise<{ sent: number; left: number }> | null = null;

export const outbox = {
  onAdded(cb: () => void): () => void {
    addedListeners.add(cb);
    return () => addedListeners.delete(cb);
  },
  async add(meta: ReportMeta, photoUri: string, now = Date.now()): Promise<void> {
    await queueWrite(async () => {
      const items = await read();
      const previous = items.find((entry) => entry.meta.client_report_id === meta.client_report_id);
      const photo = await saveOutboxPhoto(meta.client_report_id, photoUri);
      const entry: OutboxEntry = {
        meta,
        photo,
        created_at: new Date(now).toISOString(),
        last_error: 'offline',
      };
      try {
        await write([...items.filter((item) => item !== previous), entry]);
      } catch (error) {
        if (previous?.photo !== photo) await deleteOutboxPhoto(photo);
        throw error;
      }
    });
    for (const cb of addedListeners) cb();
  },
  list(now = Date.now()): Promise<OutboxEntry[]> {
    return queueWrite(async () => {
      const items = await read();
      const keep = items.filter((e) => now - Date.parse(e.created_at) < OUTBOX_TTL_MS);
      if (keep.length !== items.length) {
        await write(keep);
        await Promise.all(
          items.filter((e) => !keep.includes(e)).map((e) => deleteOutboxPhoto(e.photo)),
        );
      }
      return keep;
    });
  },
  remove(clientReportId: string): Promise<void> {
    return queueWrite(async () => {
      const items = await read();
      const entry = items.find((e) => e.meta.client_report_id === clientReportId);
      if (!entry) return;
      await write(items.filter((e) => e !== entry));
      await deleteOutboxPhoto(entry.photo);
    });
  },
  flush(client?: ApiClient, now = Date.now()): Promise<{ sent: number; left: number }> {
    flushing ??= (async () => {
      try {
        const items = await this.list(now);
        if (items.length === 0) return { sent: 0, left: 0 };
        let sent = 0;
        const attempted = new Map<string, { entry: OutboxEntry; result: SendResult['kind'] }>();
        for (const e of items) {
          const r = await sendReport(e.meta, e.photo, client);
          if (r.kind === 'ok') sent += 1;
          attempted.set(e.meta.client_report_id, { entry: e, result: r.kind });
        }
        return await queueWrite(async () => {
          const remove: OutboxEntry[] = [];
          const keep = (await read()).flatMap((entry) => {
            const attempt = attempted.get(entry.meta.client_report_id);
            if (!attempt || attempt.entry.created_at !== entry.created_at) return [entry];
            if (
              attempt.result === 'ok' ||
              attempt.result === 'out_of_area' ||
              attempt.result === 'photo'
            ) {
              remove.push(entry);
              return [];
            }
            return [{ ...entry, last_error: attempt.result }];
          });
          await write(keep);
          await Promise.all(remove.map((entry) => deleteOutboxPhoto(entry.photo)));
          return { sent, left: keep.length };
        });
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  },
};
