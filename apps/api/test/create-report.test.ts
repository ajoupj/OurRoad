import type { Pool } from '@modu/db';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryObjectStore } from '../src/platform/object-store.ts';
import { createReport } from '../src/reports/create-report.ts';
import type { ReportsDeps } from '../src/reports/deps.ts';
import type { IntakeResult } from '../src/reports/photo-intake.ts';

const reportKey = '00000000-0000-4000-8000-000000000001';
const input: IntakeResult = {
  idempotencyKey: reportKey,
  meta: {
    client_report_id: reportKey,
    location: { lat: 37.27, lng: 127.01, accuracy_m: 40, source: 'MAP_PICK' },
  },
  photo: Buffer.from('synthetic photo'),
  kind: 'jpeg',
  requestHash: Buffer.alloc(32),
};

function fixture() {
  const store = createMemoryObjectStore();
  const enqueue = vi.fn(async () => undefined);
  const deps: ReportsDeps = {
    store,
    queue: { enqueue },
    photo: {
      sniff: () => 'jpeg',
      probe: async () => ({ width: 640, height: 640 }),
      sanitize: async (jpeg) => ({ jpeg, width: 640, height: 640 }),
    },
    buckets: { quarantine: 'quarantine-test', reports: 'reports-test' },
  };
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('select count(*)')) return { rows: [{ n: 0 }] };
    if (sql.includes('select r.id') || sql.includes('insert into core.report (')) {
      return { rows: [{ id: '1' }] };
    }
    if (sql.includes('select public_code')) return { rows: [{ public_code: 'R-TEST-01' }] };
    return { rows: [] };
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  const pool = { connect, query: async () => ({ rows: [] }) } as unknown as Pool;
  return { store, deps, pool, connect, query, release, enqueue };
}

describe('report photo staging', () => {
  it('removes a staged photo when acquiring the transaction fails', async () => {
    const { store, deps, pool, connect, enqueue } = fixture();
    const failure = new Error('synthetic connection failure');
    connect.mockRejectedValueOnce(failure);

    await expect(createReport(pool, deps, 1, input)).rejects.toBe(failure);

    expect(connect).toHaveBeenCalledOnce();
    expect(store.keys(deps.buckets.quarantine)).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('removes the photo and releases the connection on rollback', async () => {
    const { store, deps, pool, query, release, enqueue } = fixture();
    const failure = new Error('synthetic queue failure');
    enqueue.mockRejectedValueOnce(failure);

    await expect(createReport(pool, deps, 1, input)).rejects.toBe(failure);

    expect(query).toHaveBeenCalledWith('rollback');
    expect(release).toHaveBeenCalledOnce();
    expect(store.keys(deps.buckets.quarantine)).toEqual([]);
  });

  it('keeps the staged photo for classification after commit', async () => {
    const { store, deps, pool, query, release, enqueue } = fixture();

    const result = await createReport(pool, deps, 1, input);

    expect(result).toMatchObject({ status: 201, body: { status: 'RECEIVED' } });
    expect(query).toHaveBeenCalledWith('commit');
    expect(release).toHaveBeenCalledOnce();
    expect(enqueue).toHaveBeenCalledOnce();
    expect(store.keys(deps.buckets.quarantine)).toHaveLength(1);
  });
});
