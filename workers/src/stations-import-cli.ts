import { readFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import { decodeText, isoDate, parseCsv, toRecords } from './facilities/normalize.ts';
import { importStationGuides } from './stations/import.ts';
import { parseKricElevators, parseStationStd, parseTransfers } from './stations/parse.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const regionCode = arg('region');
const stationsFile = arg('stations');
const elevatorsFile = arg('elevators');
const transfersFile = arg('transfers');
const observedArg = arg('observed-at');
if (
  !regionCode ||
  !stationsFile ||
  !elevatorsFile ||
  !transfersFile ||
  !process.env.DATABASE_URL ||
  (observedArg !== undefined && !isoDate(observedArg))
) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers stations:import -- --region <지역 코드> --stations <역 CSV> --elevators <엘리베이터 JSON>\n' +
      '        --transfers <환승 이동경로 CSV> [--observed-at YYYY-MM-DD] [--apply]   (DATABASE_URL 필요)\n',
  );
  process.exit(2);
}
const out = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const csv = (f: string) => toRecords(parseCsv(decodeText(readFileSync(f)).text));
const stations = parseStationStd(csv(stationsFile));
const elev = parseKricElevators(decodeText(readFileSync(elevatorsFile)).text);
const transfers = parseTransfers(csv(transfersFile));
const observedAt = elev.fetched ?? (observedArg ? isoDate(observedArg) : null);
if (!observedAt) {
  out({ status: 'FAILED', error: 'observed-at-required' });
  process.exit(1);
}
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importStationGuides(pool, {
    regionCode,
    stations,
    elevators: elev.byKey,
    transfers,
    observedAt,
    apply: process.argv.includes('--apply'),
  });
  out(r);
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
