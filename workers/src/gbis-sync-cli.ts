import { createPool } from '@modu/db';
import { createLiveReferenceClient, createReferenceClient } from './gbis/reference-client.ts';
import { syncGbisReference } from './gbis/reference-sync.ts';

const regionCode = process.argv[2];
if (!regionCode || !process.env.DATABASE_URL) {
  process.stderr.write('사용법: pnpm -F @modu/workers gbis:sync <지역 코드> (DATABASE_URL 필요)\n');
  process.exit(2);
}
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const key = process.env.GBIS_SERVICE_KEY;
  const live = process.env.TRANSIT_PROVIDER === 'gbis';
  if (live && !key) throw new Error('TRANSIT_PROVIDER=gbis needs GBIS_SERVICE_KEY');
  const liveSource =
    live && key
      ? createLiveReferenceClient({
          baseUrl: process.env.GBIS_API_BASE_URL ?? 'https://apis.data.go.kr/6410000',
          serviceKey: key,
        })
      : null;
  const source =
    liveSource ??
    createReferenceClient({ baseUrl: process.env.GBIS_BASE_URL ?? 'http://127.0.0.1:8091' });
  const started = Date.now();
  const r = await syncGbisReference(pool, source, { regionCode });
  process.stdout.write(
    `${JSON.stringify({
      mode: source.mode,
      status: r.status,
      ingest_run: r.ingestRunId,
      stats: r.stats,
      upstream_calls: liveSource ? liveSource.calls() : null,
      elapsed_s: Math.round((Date.now() - started) / 1000),
    })}\n`,
  );
} finally {
  await pool.end();
}
