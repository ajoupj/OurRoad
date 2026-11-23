import { readFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { decodeText, parseCsv, toRecords } from './facilities/normalize.ts';
import { importCrossings } from './osm/crossings.ts';
import { isGeoJsonFeatureCollection, overpassFromGeoJson } from './osm/geojson.ts';
import { importOsm } from './osm/import.ts';
import { importSignals } from './osm/signals.ts';
import type { OverpassJson } from './osm/build.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const mode = process.argv[2];
const regionCode = arg('region');
const file = arg('file');
if (
  !['osm', 'crossings', 'signals'].includes(mode ?? '') ||
  !regionCode ||
  !file ||
  !process.env.DATABASE_URL
) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers osm:import -- --region <지역 코드> --file <Overpass JSON>\n' +
      '        pnpm -F @modu/workers crossings:import -- --region <지역 코드> --file <CSV>\n' +
      '        pnpm -F @modu/workers signals:import -- --region <지역 코드> --file <CSV> (DATABASE_URL 필요)\n',
  );
  process.exit(2);
}
const text = decodeText(readFileSync(file)).text;
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  let r;
  if (mode === 'osm') {
    const parsed: unknown = JSON.parse(text);
    let json = parsed as OverpassJson;
    if (isGeoJsonFeatureCollection(parsed)) {
      const conv = overpassFromGeoJson(parsed);
      json = conv.json;
      process.stdout.write(`${JSON.stringify({ input: 'geojson', ...conv.stats })}\n`);
    }
    r = await importOsm(pool, { regionCode, json });
  } else if (mode === 'crossings') {
    r = await importCrossings(pool, { regionCode, records: toRecords(parseCsv(text)) });
  } else {
    r = await importSignals(pool, { regionCode, records: toRecords(parseCsv(text)) });
  }
  process.stdout.write(`${JSON.stringify(r)}\n`);
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
