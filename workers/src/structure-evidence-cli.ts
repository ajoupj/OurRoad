import { readFileSync, writeFileSync } from 'node:fs';
import { createPool } from '@modu/db';
import {
  importStructureEvidence,
  STRUCTURE_DEFAULT_SOURCE_KEY,
  STRUCTURE_MIN_INSIDE_M,
} from './structure/import.ts';
import { loadStructures, structureWayIds } from './structure/parse.ts';
import { structurePreviewHtml } from './structure/preview.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const dirs = process.argv.flatMap((a, i) =>
  a === '--dir' && process.argv[i + 1] ? [process.argv[i + 1]!] : [],
);
const regionCode = arg('region');
const osm = arg('osm');
const observedAt = arg('observed-at');
const preview = arg('preview');
const sourceKey = arg('source-key') ?? STRUCTURE_DEFAULT_SOURCE_KEY;
const minArg = arg('min-inside-m');
const minInsideM = minArg === undefined ? STRUCTURE_MIN_INSIDE_M : Number(minArg);
const apply = process.argv.includes('--apply');
if (
  !regionCode ||
  dirs.length === 0 ||
  !osm ||
  !observedAt ||
  !/^\d{4}-\d{2}-\d{2}$/.test(observedAt) ||
  !process.env.DATABASE_URL ||
  !(minInsideM >= 5 && minInsideM <= 200) ||
  !/^[a-z][a-z0-9_]{1,40}$/.test(sourceKey)
) {
  process.stderr.write(
    '사용법: pnpm -F @modu/workers structure:evidence -- --region <지역 코드> --dir <SHP 폴더> [--dir …] --osm <OSM JSON·GeoJSON>\n' +
      '        --observed-at <YYYY-MM-DD> [--preview <미리보기.html>] [--min-inside-m <5~200>]\n' +
      '        [--source-key <영문 소문자 키>] [--apply]   (DATABASE_URL 필요)\n',
  );
  process.exit(2);
}

const out = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
let parsed: ReturnType<typeof loadStructures>;
try {
  parsed = loadStructures(dirs);
} catch (e) {
  const err = e as Error & { missing?: string[] };
  out({
    status: 'FAILED',
    error: err.message,
    ...(err.missing ? { missing_columns: err.missing } : {}),
  });
  process.exit(1);
}
if (parsed.files === 0) {
  out({ status: 'FAILED', error: 'no-layer-files' });
  process.exit(1);
}
const ways = structureWayIds(readFileSync(osm, 'utf8'));
const input = {
  files: parsed.files,
  rows: parsed.rows,
  structures: parsed.structures.length,
  merged: parsed.merged,
  rejected: parsed.rejected,
};
const pool = createPool({ connectionString: process.env.DATABASE_URL });
try {
  const r = await importStructureEvidence(pool, {
    regionCode,
    structures: parsed.structures,
    tunnelWayIds: ways.tunnel,
    bridgeWayIds: ways.bridge,
    observedAt,
    sourceKey,
    minInsideM,
    apply,
  });
  if (preview && r.summary && r.items && !apply) {
    writeFileSync(
      preview,
      structurePreviewHtml({
        regionCode,
        summary: r.summary,
        items: r.items,
        generatedAt: new Date().toISOString(),
      }),
    );
  }
  out({
    status: r.status,
    ...(r.error ? { error: r.error } : {}),
    ...(r.error === 'no-matched-roadway-edges'
      ? { message: '조건을 만족하는 차도가 없어요. SHP와 OSM 자료의 지역 범위를 확인해 주세요.' }
      : {}),
    ingestRunId: r.ingestRunId,
    sourceKey: r.sourceKey,
    summary: r.summary,
    input,
  });
  if (r.status === 'FAILED') process.exitCode = 1;
} finally {
  await pool.end();
}
