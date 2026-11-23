import { readFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { parseCatalog } from '@modu/vision-engine';
import { syncAiModels } from './registry.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  process.stderr.write('DATABASE_URL이 필요합니다.\n');
  process.exit(2);
}
const catalog = parseCatalog(
  JSON.parse(
    readFileSync(new URL('../../../../engines/models/catalog.json', import.meta.url), 'utf8'),
  ),
);
const pool = createPool({ connectionString: url });
try {
  const r = await syncAiModels(pool, catalog);
  process.stdout.write(`${JSON.stringify({ ok: true, ...r })}\n`);
} finally {
  await pool.end();
}
