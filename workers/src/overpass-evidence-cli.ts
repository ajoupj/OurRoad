import { readFileSync, writeFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { decodeText, parseCsv, stripLabelRow, toRecords } from './facilities/normalize.ts';
import {
  importOverpassEvidence,
  OVERPASS_DEFAULT_SOURCE_KEY,
  OVERPASS_RADIUS_M,
} from './overpass/import.ts';
import {
  missingOverpassColumns,
  parseManualWays,
  parseOverpasses,
  pedestrianBridges,
} from './overpass/parse.ts';
import { overpassPreviewHtml } from './overpass/preview.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const regionCode = arg('region');
const file = arg('file');
const osm = arg('osm');
const preview = arg('preview');
const waysFile = arg('ways');
const sourceKey = arg('source-key') ?? OVERPASS_DEFAULT_SOURCE_KEY;
const radiusArg = arg('radius-m');
const radiusM = radiusArg === undefined ? OVERPASS_RADIUS_M : Number(radiusArg);
const apply = process.argv.includes('--apply');
if (
  !regionCode ||
  !file ||
  !osm ||
  !process.env.DATABASE_URL ||
  !(radiusM >= 5 && radiusM <= 60) ||
  !/^[a-z][a-z0-9_]{1,40}$/.test(sourceKey)
) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers overpass:evidence -- --region <지역 코드> --file <육교 CSV> --osm <OSM JSON·GeoJSON>\n' +
      '        [--preview <미리보기.html>] [--ways <육교명,way_id CSV>] [--source-key <영문 소문자 키>] [--radius-m <5~60>]\n' +
      '        [--apply]   (DATABASE_URL 필요)\n',
  );
  process.exit(2);
}

const out = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const t = stripLabelRow(parseCsv(decodeText(readFileSync(file)).text));
const records = toRecords(t.table);
const missing = records[0] ? missingOverpassColumns(Object.keys(records[0])) : ['육교명'];
if (missing.length > 0) {
  out({ status: 'FAILED', error: 'schema-mismatch', missing_columns: missing });
  process.exit(1);
}
const parsed = parseOverpasses(records, { firstRow: t.labelRow ? 3 : 2 });
const bridges = pedestrianBridges(readFileSync(osm, 'utf8'));
const bridgeWayIds = bridges.map((b) => b.id);
const manualWays = waysFile ? parseManualWays(decodeText(readFileSync(waysFile)).text) : {};
const rejected: Record<string, number> = {};
for (const e of parsed.errors) rejected[e.reason] = (rejected[e.reason] ?? 0) + 1;
const input = {
  read: records.length,
  valid: parsed.records.length,
  duplicates: parsed.duplicates,
  rejected,
  errors: parsed.errors.slice(0, 50),
};
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importOverpassEvidence(pool, {
    regionCode,
    records: parsed.records,
    bridgeWayIds,
    manualWays,
    sourceKey,
    radiusM,
    apply,
    withPreview: !!preview && !apply,
  });
  if (preview && r.summary && r.items && !apply) {
    writeFileSync(
      preview,
      overpassPreviewHtml({
        regionCode,
        summary: r.summary,
        items: r.items,
        radiusM,
        generatedAt: new Date().toISOString(),
        wayNames: new Map(bridges.map((b) => [b.id, b.name])),
      }),
    );
  }
  out({
    status: r.status,
    ingestRunId: r.ingestRunId,
    sourceKey: r.sourceKey,
    summary: r.summary,
    input,
  });
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
