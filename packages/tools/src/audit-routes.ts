import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClientPolicyResponse, WalkRouteWireResponse } from '@modu/contracts';
import {
  auditResponse,
  rowsCsv,
  scanForbidden,
  summarize,
  summaryMarkdown,
  type AuditRow,
  type OdPair,
} from './audit/audit.ts';
import { geojsonRecords, parseCsv, surveySegments } from './audit/survey.ts';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

export function readSurvey(path: string) {
  const text = readFileSync(path, 'utf8');
  const records = /\.(geo)?json$/i.test(path) ? geojsonRecords(text) : parseCsv(text);
  return surveySegments(records);
}

export function sourceFiles(dir: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (
        ['node_modules', '.expo', 'dist', '.vercel', 'coverage', 'test', 'e2e', 'e2e-web'].includes(
          name,
        )
      )
        continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (['.ts', '.tsx', '.js', '.json'].includes(extname(p)))
        out.push({ path: relative(ROOT, p), text: readFileSync(p, 'utf8') });
    }
  };
  walk(dir);
  return out;
}

const koreaToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const api = (arg('api', 'http://127.0.0.1:8000') ?? '').replace(/\/$/, '');
  const surveyPath = arg('survey');
  const pairsPath = arg('pairs');
  const out = arg('out', 'audit-out')!;
  const asOf = arg('as-of', koreaToday())!;
  const appSrc = arg('app-src', join(ROOT, 'apps', 'mobile'))!;
  const gapMs = Number(arg('gap-ms', '2100'));
  if (!surveyPath || !pairsPath) {
    process.stderr.write(
      '사용법: pnpm -F @modu/tools audit-routes -- --survey <CSV|GeoJSON> --pairs <OD JSON> [--api 주소] [--as-of YYYY-MM-DD] [--out 폴더]\n',
    );
    process.exit(2);
  }
  const { segments, skipped } = readSurvey(surveyPath);
  const pairs = JSON.parse(readFileSync(pairsPath, 'utf8')) as OdPair[];
  const policy = ClientPolicyResponse.parse(
    await (await fetch(`${api}/v1/meta/client-policy`)).json(),
  );
  const t = {
    maxAbsSlopePct: policy.thresholds.steep_slope_violation_abs_pct,
    maxKerbCm: policy.thresholds.kerb_violation_cm,
    minWidthM: policy.thresholds.width_violation_m,
  };
  const dev = await fetch(`${api}/v1/devices`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform: 'android', app_version: '0.1.0' }),
  });
  if (!dev.ok) throw new Error(`기기 등록 ${dev.status}`);
  const token = ((await dev.json()) as { device_token: string }).device_token;
  const rows: AuditRow[] = [];
  for (const [i, pair] of pairs.entries()) {
    if (i > 0) await sleep(gapMs);
    const res = await fetch(`${api}/v1/routes/walk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Device ${token}` },
      body: JSON.stringify({
        origin: pair.origin,
        destination: pair.destination,
        constraints: pair.constraints,
        preferences: [],
      }),
    });
    if (!res.ok) throw new Error(`경로 ${pair.id}: HTTP ${res.status}`);
    rows.push(
      auditResponse(pair, WalkRouteWireResponse.parse(await res.json()), segments, t, asOf),
    );
  }
  const summary = summarize(rows);
  const hits = scanForbidden(sourceFiles(appSrc));
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'rows.csv'), rowsCsv(rows));
  writeFileSync(
    join(out, 'summary.json'),
    `${JSON.stringify({ as_of: asOf, api, policy_version: policy.policy_version, thresholds: t, survey_segments: segments.length, survey_skipped: skipped, summary, forbidden_hits: hits }, null, 2)}\n`,
  );
  writeFileSync(join(out, 'report.md'), `${summaryMarkdown(summary, hits.length)}\n`);
  process.stdout.write(`${summaryMarkdown(summary, hits.length)}\n`);
  const bad =
    summary.violation_routes +
    summary.api_unverified_routes +
    summary.reasonless_no_route +
    summary.contract_breaks +
    hits.length;
  process.exitCode = bad === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
