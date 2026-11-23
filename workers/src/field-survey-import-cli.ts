import { readFileSync, writeFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { geojsonRecords } from './field-survey/geojson.ts';
import { importFieldSurvey, reportCsv } from './field-survey/import.ts';
import { decodeText, parseCsv, toRecords } from './facilities/normalize.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const regionCode = arg('region');
const file = arg('file');
const report = arg('report');
if (!regionCode || !file || !process.env.DATABASE_URL) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers field-survey:import -- --region <지역 코드> --file <CSV|GeoJSON> [--apply] [--report <경로>] (DATABASE_URL 필요)\n',
  );
  process.exit(2);
}
const text = decodeText(readFileSync(file)).text;
const records = /\.(geo)?json$/i.test(file) ? geojsonRecords(text) : toRecords(parseCsv(text));
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importFieldSurvey(pool, {
    regionCode,
    records,
    apply: process.argv.includes('--apply'),
  });
  if (report) writeFileSync(report, reportCsv(records, r.issues));
  process.stdout.write(
    `${JSON.stringify({
      status: r.status,
      ingest_run: r.ingestRunId,
      summary: r.summary,
      issues: r.issues.map((i) => ({
        row: i.row,
        column: i.column,
        code: i.code,
        severity: i.severity,
      })),
    })}\n`,
  );
  if (r.status === 'REJECTED') process.exitCode = 1;
} finally {
  await pool.end();
}
