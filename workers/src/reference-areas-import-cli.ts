import { readFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { decodeText, isoDate, parseCsv, toRecords } from './facilities/normalize.ts';
import { importReferenceAreas } from './reference-areas/import.ts';
import {
  parseAccidentZones,
  parseChildZones,
  parseElderlyDisabledZones,
  type AreaRecord,
} from './reference-areas/parse.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const regionCode = arg('region');
const observedAt = isoDate(arg('observed-at'));
const accidents = arg('accidents');
const elderly = arg('elderly-disabled');
const child = arg('child');
if (!regionCode || !observedAt || !process.env.DATABASE_URL || (!accidents && !elderly && !child)) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers reference-areas:import -- --region <지역 코드> --observed-at YYYY-MM-DD\n' +
      '        [--accidents <JSON>] [--elderly-disabled <CSV>] [--child <CSV>] [--apply]   (하나 이상, DATABASE_URL 필요)\n',
  );
  process.exit(2);
}
const csv = (f: string) => toRecords(parseCsv(decodeText(readFileSync(f)).text));
const records: AreaRecord[] = [
  ...(accidents ? parseAccidentZones(decodeText(readFileSync(accidents)).text) : []),
  ...(elderly ? parseElderlyDisabledZones(csv(elderly)) : []),
  ...(child ? parseChildZones(csv(child)) : []),
];
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importReferenceAreas(pool, {
    regionCode,
    records,
    defaultObservedAt: observedAt,
    apply: process.argv.includes('--apply'),
  });
  process.stdout.write(`${JSON.stringify(r)}\n`);
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
