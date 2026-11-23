import { readFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { importFacilities } from './facilities/import.ts';
import {
  decodeText,
  FACILITY_PROFILES,
  isoDate,
  jsonRecords,
  parseCsv,
  stripLabelRow,
  toRecords,
  type FacilityProfile,
} from './facilities/normalize.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const regionCode = arg('region');
const profile = arg('profile') as FacilityProfile | undefined;
const file = arg('file');
const observedArg = arg('observed-at');
if (
  !regionCode ||
  !profile ||
  !FACILITY_PROFILES.includes(profile) ||
  !file ||
  !process.env.DATABASE_URL ||
  (observedArg && !isoDate(observedArg))
) {
  process.stderr.write(
    `사용법: pnpm -F @modu/workers facilities:import -- --region <지역 코드> --profile <${FACILITY_PROFILES.join('|')}> --file <경로> [--observed-at YYYY-MM-DD] [--eval <평가 정보 JSON — disabled-facility>] (DATABASE_URL 필요)\n`,
  );
  process.exit(2);
}
const bytes = readFileSync(file);
const isJson = file.toLowerCase().endsWith('.json');
const decoded = decodeText(bytes);
const table = isJson ? null : stripLabelRow(parseCsv(decoded.text));
const records = table ? toRecords(table.table) : jsonRecords(decoded.text);
const evalFile = arg('eval');
const disabledFacilityEvaluations: unknown =
  profile === 'disabled-facility' && evalFile
    ? JSON.parse(decodeText(readFileSync(evalFile)).text)
    : undefined;
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importFacilities(pool, {
    regionCode,
    profile,
    records,
    disabledFacilityEvaluations,
    defaultObservedAt: observedArg ? isoDate(observedArg) : null,
    firstDataRow: table?.labelRow ? 3 : 2,
    encoding: decoded.encoding,
  });
  process.stdout.write(`${JSON.stringify(r)}\n`);
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
