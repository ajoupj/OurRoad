import {
  createReadStream,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { decodeText, parseCsv, toRecords } from './facilities/normalize.ts';
import {
  addressTextKey,
  INDEX_COLUMNS,
  indexRow,
  lookupKey,
  parseRoadAddressLine,
} from './juso/parse.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const dir = arg('dir');
const sido = arg('sido');
const sigungu = arg('sigungu') ?? '';
const outFile = arg('out');
const matchCsv = arg('match-csv');
const matchColumn = arg('match-column');
if (!dir || !sido || !outFile || (matchCsv && !matchColumn)) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers juso:extract -- --dir <rnaddrkor_*.txt 폴더> --sido <시도명> [--sigungu <시군구명>]\n' +
      '        --out <결과 TSV> [--match-csv <CSV> --match-column <주소 열>]\n',
  );
  process.exit(2);
}

function firstSido(path: string): string | null {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const line = new TextDecoder('euc-kr').decode(buf.subarray(0, n)).split('\n')[0] ?? '';
    return line.split('|')[2]?.trim() || null;
  } finally {
    closeSync(fd);
  }
}

async function* lines(path: string): AsyncGenerator<string> {
  const decoder = new TextDecoder('euc-kr');
  let rest = '';
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {
    const text = rest + decoder.decode(chunk as Buffer, { stream: true });
    const parts = text.split('\n');
    rest = parts.pop() ?? '';
    yield* parts;
  }
  rest += decoder.decode();
  if (rest.trim() !== '') yield rest;
}

const files = readdirSync(dir)
  .filter((f) => /^rnaddrkor_.+\.txt$/i.test(f))
  .sort();
const stats = {
  files_total: files.length,
  files_read: 0,
  lines: 0,
  bad_lines: 0,
  kept: 0,
  by_sigungu: {} as Record<string, number>,
  match: undefined as
    | undefined
    | { rows: number; with_address: number; parsed: number; in_scope: number; matched: number },
};
const out: string[] = [INDEX_COLUMNS.join('\t')];
const keys = new Set<string>();
for (const f of files) {
  const path = join(dir, f);
  if (firstSido(path) !== sido) continue;
  stats.files_read += 1;
  for await (const line of lines(path)) {
    if (line.trim() === '') continue;
    stats.lines += 1;
    const a = parseRoadAddressLine(line);
    if (!a) {
      stats.bad_lines += 1;
      continue;
    }
    if (a.sido !== sido || !a.sigungu.startsWith(sigungu)) continue;
    stats.kept += 1;
    stats.by_sigungu[a.sigungu] = (stats.by_sigungu[a.sigungu] ?? 0) + 1;
    out.push(indexRow(a));
    keys.add(lookupKey(a));
  }
}
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${out.join('\n')}\n`, 'utf8');

if (matchCsv && matchColumn) {
  const records = toRecords(parseCsv(decodeText(readFileSync(matchCsv)).text));
  const scope = sigungu.replace(/\s+/g, '');
  const m = { rows: records.length, with_address: 0, parsed: 0, in_scope: 0, matched: 0 };
  for (const r of records) {
    const text = r[matchColumn];
    if (!text) continue;
    m.with_address += 1;
    const k = addressTextKey(text);
    if (!k) continue;
    m.parsed += 1;
    if (!k.split('|')[0]!.startsWith(scope)) continue;
    m.in_scope += 1;
    if (keys.has(k)) m.matched += 1;
  }
  stats.match = m;
}
process.stdout.write(
  `${JSON.stringify({ status: stats.kept > 0 ? 'SUCCEEDED' : 'EMPTY', sido, sigungu, ...stats })}\n`,
);
if (stats.kept === 0) process.exitCode = 1;
