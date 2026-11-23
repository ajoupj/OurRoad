import { readFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { decodeText, isoDate, parseCsv, stripLabelRow, toRecords } from './facilities/normalize.ts';
import { importSidewalks, SIDEWALK_DEFAULT_SOURCE_KEY } from './sidewalk/import.ts';
import { geojsonRecords, missingSidewalkColumns, parseSidewalks } from './sidewalk/parse.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const regionCode = arg('region');
const file = arg('file');
const observedAt = isoDate(arg('observed-at'));
const sridArg = arg('srid');
const srid = sridArg === undefined ? null : Number(sridArg);
const tolArg = arg('tolerance-m');
const toleranceM = tolArg === undefined ? undefined : Number(tolArg);
const roadTolArg = arg('road-tolerance-m');
const roadToleranceM = roadTolArg === undefined ? undefined : Number(roadTolArg);
const sourceKey = arg('source-key') ?? SIDEWALK_DEFAULT_SOURCE_KEY;
if (
  !regionCode ||
  !file ||
  !observedAt ||
  !process.env.DATABASE_URL ||
  (srid !== null && !(Number.isInteger(srid) && srid > 0)) ||
  (toleranceM !== undefined && !(toleranceM > 0 && toleranceM <= 15)) ||
  (roadToleranceM !== undefined && !(roadToleranceM > 0 && roadToleranceM <= 20)) ||
  !/^[a-z][a-z0-9_]{1,40}$/.test(sourceKey)
) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers sidewalk:import -- --region <지역 코드> --file <CSV 또는 GeoJSON> --observed-at YYYY-MM-DD\n' +
      '        [--srid <EPSG>] [--source-key <영문 소문자 키>] [--tolerance-m <1~15>] [--road-tolerance-m <1~20>]\n' +
      '        [--apply]   (DATABASE_URL 필요)\n',
  );
  process.exit(2);
}

const decoded = decodeText(readFileSync(file));
const isGeoJson = /\.(geo)?json$/i.test(file);
let records: Record<string, string>[];
let firstRow = 1;
let labelRow = false;
if (isGeoJson) {
  records = geojsonRecords(decoded.text);
} else {
  const t = stripLabelRow(parseCsv(decoded.text));
  labelRow = t.labelRow;
  records = toRecords(t.table);
  firstRow = labelRow ? 3 : 2;
}
const out = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const missing = records[0] ? missingSidewalkColumns(Object.keys(records[0])) : ['GEOM'];
if (missing.length > 0) {
  out({ status: 'FAILED', error: 'schema-mismatch', missing_columns: missing });
  process.exit(1);
}
const parsed = parseSidewalks(records, { firstRow, srid: isGeoJson ? (srid ?? 4326) : srid });
const rejected: Record<string, number> = {};
for (const e of parsed.errors) rejected[e.reason] = (rejected[e.reason] ?? 0) + 1;
const input = {
  read: records.length,
  label_row: labelRow,
  encoding: decoded.encoding,
  valid: parsed.features.length,
  duplicates: parsed.duplicates,
  rejected,
  errors: parsed.errors.slice(0, 50),
  srid: parsed.srid,
  srid_detected: parsed.sridDetected,
};
if (parsed.srid === null) {
  out({ status: 'FAILED', error: 'srid-required', input });
  process.exit(1);
}
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importSidewalks(pool, {
    regionCode,
    features: parsed.features,
    srid: parsed.srid,
    observedAt,
    sourceKey,
    ...(toleranceM !== undefined ? { toleranceM } : {}),
    ...(roadToleranceM !== undefined ? { roadToleranceM } : {}),
    apply: process.argv.includes('--apply'),
  });
  out({ ...r, input });
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
