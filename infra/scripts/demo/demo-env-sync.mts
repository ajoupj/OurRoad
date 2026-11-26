import { supabaseQuery, type QueryFn } from '../db/supabase-migrate.mts';
import { isMain } from '../shared/workspace.mjs';
import {
  DEFAULT_MAX_BYTES,
  insertBatches,
  nullableSqlNumber,
  nullableSqlText,
} from './sql-batches.mts';

export const METRIC_SOURCE: Record<string, { key: string; job: string }> = {
  LST_C: { key: 'landsat_c2_l2', job: 'satellite_lst_ndvi' },
  NDVI: { key: 'sentinel2_l2a', job: 'satellite_lst_ndvi' },
  DEM_SLOPE_PCT: { key: 'cop_dem_glo30', job: 'satellite_dem' },
};

interface EdgeHash {
  id: string;
  h: string;
}
interface MetricRow {
  edge_id: string;
  metric: string;
  value: number;
  percentile: number | null;
  scene_ids: string[];
  d_from: string | null;
  d_to: string | null;
  method_version: string;
}
interface SceneRow {
  collection: string;
  scene_id: string;
  acquired_at: string;
  cloud_cover: number | null;
  license: string;
  processing_version: string;
  stac_href: string;
}
interface SourceRow {
  key: string;
  name: string;
  provider: string;
  license: string;
  refresh_policy: string | null;
}
export interface EnvSnapshot {
  edges: EdgeHash[];
  metrics: MetricRow[];
  scenes: SceneRow[];
  sources: SourceRow[];
}

const textArray = (a: string[]) => `array[${a.map(nullableSqlText).join(', ')}]::text[]`;

const EDGES_SQL = (region: string) =>
  `select e.id::text as id, md5(st_asbinary(e.geom)) as h from core.ped_edge e
     join core.region r on r.id = e.region_id where r.code = ${nullableSqlText(region)} order by e.id`;

export async function readSnapshot(q: QueryFn, region: string): Promise<EnvSnapshot> {
  const metrics = Object.keys(METRIC_SOURCE).map(nullableSqlText).join(', ');
  const edges = (await q(EDGES_SQL(region))) as EdgeHash[];
  const rows = (await q(
    `select m.edge_id::text as edge_id, m.metric, m.value, m.percentile, m.scene_ids,
            to_char(m.observed_date_from, 'YYYY-MM-DD') as d_from, to_char(m.observed_date_to, 'YYYY-MM-DD') as d_to, m.method_version
       from core.edge_env_metric m join core.ped_edge e on e.id = m.edge_id join core.region r on r.id = e.region_id
      where r.code = ${nullableSqlText(region)} and m.metric in (${metrics}) order by m.metric, m.edge_id`,
  )) as MetricRow[];
  const scenes = (await q(
    `select s.collection, s.scene_id, to_char(s.acquired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as acquired_at,
            s.cloud_cover, s.license, s.processing_version, s.stac_href
       from core.satellite_scene s join core.region r on r.id = s.aoi_region_id
      where r.code = ${nullableSqlText(region)} and s.tiles_active order by s.collection, s.acquired_at`,
  )) as SceneRow[];
  const keys = [...new Set(Object.values(METRIC_SOURCE).map((s) => s.key))]
    .map(nullableSqlText)
    .join(', ');
  const sources = (await q(
    `select key, name, provider, license, refresh_policy from ops.data_source where key in (${keys}) order by key`,
  )) as SourceRow[];
  return {
    edges,
    metrics: rows.map((r) => ({
      ...r,
      value: Number(r.value),
      percentile: r.percentile === null ? null : Number(r.percentile),
    })),
    scenes: scenes.map((s) => ({
      ...s,
      cloud_cover: s.cloud_cover === null ? null : Number(s.cloud_cover),
    })),
    sources,
  };
}

export function syncBatches(
  src: EnvSnapshot,
  region: string,
  replace = false,
  maxBytes = DEFAULT_MAX_BYTES,
): string[] {
  const first: string[] = ['begin;'];
  if (replace) {
    first.push(
      `delete from core.edge_env_metric m using core.ped_edge e, core.region r
        where m.edge_id = e.id and e.region_id = r.id and r.code = ${nullableSqlText(region)} and m.is_demo
          and m.metric in (${Object.keys(METRIC_SOURCE).map(nullableSqlText).join(', ')});`,
    );
  }
  for (const s of src.sources) {
    first.push(
      `insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok)
       values (${nullableSqlText(s.key)}, ${nullableSqlText(s.name)}, ${nullableSqlText(s.provider)}, ${nullableSqlText(s.license)}, ${nullableSqlText(s.refresh_policy)}, false)
       on conflict (key) do update set name = excluded.name;`,
    );
  }
  for (const s of src.scenes) {
    first.push(
      `insert into core.satellite_scene (collection, scene_id, acquired_at, cloud_cover, aoi_region_id, license, processing_version, stac_href, tile_prefix, tiles_active)
       select ${nullableSqlText(s.collection)}, ${nullableSqlText(s.scene_id)}, ${nullableSqlText(s.acquired_at)}::timestamptz, ${nullableSqlNumber(s.cloud_cover)}, r.id, ${nullableSqlText(s.license)},
              ${nullableSqlText(s.processing_version)}, ${nullableSqlText(s.stac_href)}, null, false
         from core.region r where r.code = ${nullableSqlText(region)}
       on conflict (collection, scene_id, processing_version) do nothing;`,
    );
  }
  first.push('commit;');
  const out = [first.join('\n')];
  out.push(
    ...insertBatches(
      'insert into core.edge_env_metric (edge_id, metric, value, percentile, scene_ids, observed_date_from, observed_date_to, method_version, is_demo) values',
      src.metrics.map(
        (m) =>
          `(${nullableSqlNumber(Number(m.edge_id))}, ${nullableSqlText(m.metric)}, ${nullableSqlNumber(m.value)}, ${nullableSqlNumber(m.percentile)}, ${textArray(m.scene_ids)}, ` +
          `${m.d_from ? `${nullableSqlText(m.d_from)}::date` : 'null'}, ${m.d_to ? `${nullableSqlText(m.d_to)}::date` : 'null'}, ${nullableSqlText(m.method_version)}, true)`,
      ),
      '',
      maxBytes,
    ),
  );
  const last: string[] = ['begin;'];
  for (const [metric, { key, job }] of Object.entries(METRIC_SOURCE)) {
    const n = src.metrics.filter((m) => m.metric === metric).length;
    if (!n) continue;
    const stats = JSON.stringify({
      copied_from: 'local-processing',
      region,
      metric,
      method_version: src.metrics.find((m) => m.metric === metric)!.method_version,
      reference_only: true,
      tiles: 'not-in-demo',
    });
    last.push(
      `insert into ops.ingest_run (data_source_id, job_name, finished_at, status, record_count, stats)
       select d.id, ${nullableSqlText(job)}, now(), 'SUCCEEDED', ${n}, ${nullableSqlText(stats)}::jsonb from ops.data_source d where d.key = ${nullableSqlText(key)};`,
    );
  }
  last.push('commit;');
  out.push(last.join('\n'));
  return out;
}

export function syncSql(src: EnvSnapshot, region: string, replace = false): string {
  return syncBatches(src, region, replace, Number.MAX_SAFE_INTEGER).join('\n');
}

export interface SyncPlan {
  edges: number;
  metrics: Record<string, number>;
  scenes: number;
  applied: boolean;
}

export async function syncEnv(
  src: QueryFn,
  dst: QueryFn,
  opts: {
    region: string;
    apply: boolean;
    replace?: boolean;
    maxBytes?: number;
    log?: (s: string) => void;
  },
): Promise<SyncPlan> {
  const log = opts.log ?? ((s: string) => console.log(s));
  const snap = await readSnapshot(src, opts.region);
  if (!snap.edges.length) throw new Error(`원본에 '${opts.region}' 간선이 없음`);
  const dstEdges = (await dst(EDGES_SQL(opts.region))) as EdgeHash[];
  const same =
    dstEdges.length === snap.edges.length &&
    dstEdges.every((e, i) => e.id === snap.edges[i]!.id && e.h === snap.edges[i]!.h);
  if (!same) {
    throw new Error(
      `간선이 다름(원본 ${snap.edges.length}개, 대상 ${dstEdges.length}개) — 같은 빌드에서 나온 DB가 아니면 옮기지 않는다. 멈춤`,
    );
  }
  const existing = (await dst(
    `select m.metric, count(*)::int as n, count(*) filter (where not m.is_demo)::int as real
       from core.edge_env_metric m join core.ped_edge e on e.id = m.edge_id
       join core.region r on r.id = e.region_id
      where r.code = ${nullableSqlText(opts.region)} and m.metric in (${Object.keys(METRIC_SOURCE).map(nullableSqlText).join(', ')})
      group by m.metric`,
  )) as { metric: string; n: number; real: number }[];
  if (existing.some((e) => e.real > 0)) {
    throw new Error('대상에 가상 표시가 없는 지표가 있음 — 이 도구는 지우지 않는다. 멈춤');
  }
  if (existing.length && !opts.replace) {
    throw new Error(
      `대상에 이미 지표가 있음(${existing.map((e) => `${e.metric} ${e.n}`).join(', ')}) — 바꾸려면 --replace(가상 지표만 지우고 다시 넣음). 멈춤`,
    );
  }
  const metrics: Record<string, number> = {};
  for (const m of snap.metrics) metrics[m.metric] = (metrics[m.metric] ?? 0) + 1;
  const plan: SyncPlan = {
    edges: snap.edges.length,
    metrics,
    scenes: snap.scenes.length,
    applied: false,
  };
  log(
    `간선 ${plan.edges}개 일치. 옮길 것: 지표 ${
      Object.entries(metrics)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ') || '없음'
    }, 장면 ${plan.scenes}개(타일 비활성)`,
  );
  if (!opts.apply) {
    log('미리보기만 했어요(--apply로 실행).');
    return plan;
  }
  const batches = syncBatches(
    snap,
    opts.region,
    opts.replace === true && existing.length > 0,
    opts.maxBytes,
  );
  for (const [i, b] of batches.entries()) {
    try {
      await dst(b);
    } catch (e) {
      throw new Error(`묶음 ${i + 1}/${batches.length}에서 멈춤: ${(e as Error).message}`, {
        cause: e,
      });
    }
  }
  log(
    existing.length
      ? `가상 지표를 바꿔 넣음(묶음 ${batches.length}개).`
      : `적용함(묶음 ${batches.length}개).`,
  );
  return { ...plan, applied: true };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const ri = args.indexOf('--region');
  const region = ri >= 0 ? args[ri + 1] : undefined;
  const name = args.find((a, i) => !a.startsWith('--') && i !== ri + 1);
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const local = process.env.DATABASE_URL;
  if (!name || !region || !token || !local) {
    console.error(
      '루트 .env에 로컬 DATABASE_URL과 SUPABASE_ACCESS_TOKEN을 설정하세요.\npnpm run demo:env-sync -- <프로젝트 이름> --region <지역 코드> [--apply]',
    );
    process.exit(2);
  }
  if (!['localhost', '127.0.0.1'].includes(new URL(local).hostname)) {
    console.error('원본 DATABASE_URL은 로컬 DB만');
    process.exit(2);
  }
  const res = await fetch('https://api.supabase.com/v1/projects', {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.error(`프로젝트 목록 ${res.status} — 토큰을 확인하세요.`);
    process.exit(1);
  }
  const p = ((await res.json()) as { id: string; name: string }[]).find((x) => x.name === name);
  if (!p) {
    console.error(`프로젝트 '${name}' 없음`);
    process.exit(1);
  }
  const { createPool } = await import('../../../packages/db/src/client.ts');
  const pool = createPool({ connectionString: local });
  try {
    const src: QueryFn = async (sql) => (await pool.query(sql)).rows;
    await syncEnv(src, supabaseQuery(p.id, token), {
      region,
      apply: args.includes('--apply'),
      replace: args.includes('--replace'),
    });
  } finally {
    await pool.end();
  }
}
