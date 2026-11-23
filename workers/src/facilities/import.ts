import type { Pool, PoolClient } from 'pg';
import { ulid } from '../lib/ulid.ts';
import { IMPORT_STATEMENT_TIMEOUT } from '../osm/import.ts';
import {
  checksum,
  disabledFacilityLoadable,
  evalItems,
  normalizeRecords,
  type FacilityProfile,
  type NormalizedFacility,
  type RejectReason,
  type RowError,
} from './normalize.ts';

export const FACILITY_IMPORT_JOB = 'facilities_import';

interface SourceMeta {
  key: string;
  name: string;
  provider: string;
  license: string;
  url: string | null;
}

export const FACILITY_SOURCES: Record<FacilityProfile, SourceMeta> = {
  'facility-v1': {
    key: 'fac_template',
    name: '편의시설 정리 자료(템플릿)',
    provider: '모두의 길 운영팀(지자체 공개자료·현장 확인 정리)',
    license: '원 자료 이용허락을 행마다 확인',
    url: null,
  },
  'public-toilet': {
    key: 'fac_public_toilet',
    name: '전국공중화장실표준데이터',
    provider: '공공데이터포털(지자체 제공)',
    license: '공공데이터포털 이용허락(확인 필요)',
    url: 'https://www.data.go.kr/data/15012892/standard.do',
  },
  'cooling-shelter': {
    key: 'fac_cooling_shelter',
    name: '무더위쉼터',
    provider: '행정안전부 재난안전데이터 공유플랫폼',
    license: '공공누리 제3유형(재난안전데이터 공유플랫폼 상세 페이지, 2026-11-20 확인)',
    url: 'https://www.safetydata.go.kr/disaster-data/view?dataSn=1338',
  },
  'disabled-facility': {
    key: 'fac_disabled_facility',
    name: '장애인편의시설 현황(목록 + 평가 정보)',
    provider: '한국사회보장정보원(공공데이터포털 15092317)',
    license: '이용허락범위 제한 없음(2026-11-20 확인)',
    url: 'https://www.data.go.kr/data/15092317/openapi.do',
  },
  'urban-park': {
    key: 'fac_urban_park',
    name: '전국도시공원정보표준데이터',
    provider: '공공데이터포털(지자체 제공)',
    license: '공공데이터포털 이용허락(확인 필요)',
    url: 'https://www.data.go.kr/data/15012890/standard.do',
  },
  'wheelchair-charger': {
    key: 'fac_wheelchair_charger',
    name: '전국전동휠체어급속충전기표준데이터',
    provider: '공공데이터포털(지자체 제공)',
    license: '공공데이터포털 이용허락(확인 필요)',
    url: 'https://www.data.go.kr/data/15034533/standard.do',
  },
};

const REQUIRED_COLUMNS: Record<FacilityProfile, string[][]> = {
  'facility-v1': [['type'], ['name'], ['lat'], ['lng']],
  'public-toilet': [['화장실명'], ['WGS84위도', '위도'], ['WGS84경도', '경도']],
  'cooling-shelter': [
    ['RSTR_NM', '쉼터명칭', '쉼터명', '시설명'],
    ['LA', 'LAT', '위도'],
    ['LO', 'LOT', '경도'],
  ],
  'disabled-facility': [['faclNm'], ['faclLat'], ['faclLng'], ['faclTyCd'], ['wfcltId']],
  'urban-park': [['공원명'], ['위도'], ['경도'], ['관리번호']],
  'wheelchair-charger': [['시설명'], ['위도'], ['경도']],
};

export function missingColumns(profile: FacilityProfile, columns: string[]): string[] {
  const have = new Set(columns);
  return REQUIRED_COLUMNS[profile]
    .filter((alts) => !alts.some((c) => have.has(c)))
    .map((a) => a[0]!);
}

export interface FacilityImportStats {
  read: number;
  valid: number;
  rejected: Partial<Record<RejectReason, number>>;
  errors: RowError[];
  duplicates: number;
  outside_area: number;
  inserted: number;
  updated: number;
  unchanged: number;
  deactivated: number;
  pending_evaluations?: number;
  stale: number;
  by_type: Record<string, number>;
}

export interface FacilityImportResult {
  status: 'SUCCEEDED' | 'SKIPPED_DUPLICATE' | 'FAILED';
  ingestRunId: number;
  error?: string;
  stats?: FacilityImportStats;
}

export interface FacilityImportInput {
  regionCode: string;
  profile: FacilityProfile;
  records: Record<string, string>[];
  disabledFacilityEvaluations?: unknown;
  defaultObservedAt?: string | null;
  firstDataRow?: number;
  encoding?: string;
  now?: Date;
}

async function ensureDataSource(pool: Pool, meta: SourceMeta): Promise<number> {
  await pool.query(
    `insert into ops.data_source (key, name, provider, license, url, refresh_policy, accepted_for_ok)
     values ($1, $2, $3, $4, $5, 'manual', false)
     on conflict (key) do nothing`,
    [meta.key, meta.name, meta.provider, meta.license, meta.url],
  );
  const { rows } = await pool.query<{ id: string }>(
    'select id from ops.data_source where key = $1',
    [meta.key],
  );
  return Number(rows[0]!.id);
}

async function inTxn<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local statement_timeout = '${IMPORT_STATEMENT_TIMEOUT}'`);
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

const monthsBefore = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() - n);
  return x.toISOString().slice(0, 10);
};

function isEvaluationItem(value: unknown): value is { evalInfo?: string } {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (!('evalInfo' in value) || typeof value.evalInfo === 'string')
  );
}

function disabledFacilitySnapshot(records: Record<string, string>[], evaluations: unknown) {
  const cache =
    evaluations !== null && typeof evaluations === 'object' && !Array.isArray(evaluations)
      ? (evaluations as Record<string, unknown>)
      : null;
  const pending = new Set<string>();
  const available = new Set<string>();
  const merged = records.map((record) => {
    const id = record.wfcltId;
    const items = id && cache && Object.hasOwn(cache, id) ? cache[id] : undefined;
    if (id && Array.isArray(items) && items.every(isEvaluationItem)) {
      available.add(id);
      const detail = items.flatMap((item) => [...evalItems(item.evalInfo)]);
      return { ...record, evalInfo: [...new Set(detail)].join(', ') };
    }
    if (id && evalItems(record.evalInfo).size > 0) available.add(id);
    if (id && disabledFacilityLoadable(record)) pending.add(id);
    return record;
  });
  for (const id of available) pending.delete(id);
  return { records: merged, pending: pending.size };
}

export async function importFacilities(
  pool: Pool,
  input: FacilityImportInput,
): Promise<FacilityImportResult> {
  const now = input.now ?? new Date();
  const region = await pool.query<{ id: string; fp: string }>(
    `select id, md5(st_asbinary(boundary)) || ':' || service_buffer_m as fp
       from core.region where code = $1 and boundary is not null`,
    [input.regionCode],
  );
  if (!region.rows[0]) throw new Error(`unknown region ${input.regionCode}`);
  const regionId = Number(region.rows[0].id);
  const regionFingerprint = region.rows[0].fp;
  const meta = FACILITY_SOURCES[input.profile];
  const dataSourceId = await ensureDataSource(pool, meta);
  const run = await pool.query<{ id: string }>(
    `insert into ops.ingest_run (data_source_id, job_name, started_at, status) values ($1, $2, $3, 'RUNNING') returning id`,
    [dataSourceId, FACILITY_IMPORT_JOB, now],
  );
  const runId = Number(run.rows[0]!.id);
  const fail = async (code: string, stats?: unknown): Promise<FacilityImportResult> => {
    await pool.query(
      `update ops.ingest_run set status = 'FAILED', finished_at = now(), error = $2, stats = $3 where id = $1`,
      [runId, code, JSON.stringify(stats ?? {})],
    );
    return { status: 'FAILED', ingestRunId: runId, error: code };
  };

  if (input.records.length === 0) return fail('empty');
  const missing = missingColumns(input.profile, Object.keys(input.records[0]!));
  if (missing.length > 0) return fail('schema-mismatch', { missing_columns: missing });

  const snapshot =
    input.profile === 'disabled-facility'
      ? disabledFacilitySnapshot(input.records, input.disabledFacilityEvaluations)
      : null;
  const partial = (snapshot?.pending ?? 0) > 0;
  const norm = normalizeRecords(input.profile, snapshot?.records ?? input.records, {
    defaultObservedAt: input.defaultObservedAt ?? null,
    firstRow: input.firstDataRow ?? 2,
  });
  const rejected: FacilityImportStats['rejected'] = {};
  for (const e of norm.errors) rejected[e.reason] = (rejected[e.reason] ?? 0) + 1;
  const base = {
    read: input.records.length,
    valid: norm.rows.length,
    rejected,
    errors: norm.errors.slice(0, 50),
    duplicates: norm.duplicates,
    ...(snapshot ? { pending_evaluations: snapshot.pending } : {}),
  };
  if (norm.rows.length === 0) return fail('no-valid-rows', base);

  // Identical normalized rows in a later complete snapshot must still run deactivation.
  const sum = checksum(
    `${input.regionCode}@${regionFingerprint}${partial ? '|partial-evaluations' : ''}`,
    input.profile,
    norm.rows,
  );
  const last = await pool.query<{ sha: string | null }>(
    `select stats->>'input_sha' as sha from ops.ingest_run
      where data_source_id = $1 and job_name = $2 and status = 'SUCCEEDED' and stats->>'region' = $3
      order by finished_at desc nulls last, id desc limit 1`,
    [dataSourceId, FACILITY_IMPORT_JOB, input.regionCode],
  );
  if (last.rows[0]?.sha === sum) {
    await pool.query(
      `update ops.ingest_run set status = 'SKIPPED_DUPLICATE', finished_at = now(), record_count = 0, stats = $2 where id = $1`,
      [
        runId,
        JSON.stringify({
          ...base,
          region: input.regionCode,
          input_sha: sum,
          encoding: input.encoding ?? null,
        }),
      ],
    );
    return { status: 'SKIPPED_DUPLICATE', ingestRunId: runId };
  }

  try {
    const stats = await inTxn(pool, async (c) => {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [
        `${FACILITY_IMPORT_JOB}:${input.profile}:${regionId}`,
      ]);
      await c.query(
        `create temp table fac_in (
           source_ref text primary key, public_id text, type text, name text, geom geometry(Point, 4326),
           entrance_geom geometry(Point, 4326), accessibility jsonb, observed_at date, verified_at date,
           source_type text, inside boolean) on commit drop`,
      );
      const payload = norm.rows.map((r: NormalizedFacility) => ({
        ref: r.sourceRef,
        pid: `fc_${ulid(now.getTime())}`,
        type: r.type,
        name: r.name,
        lng: r.lng,
        lat: r.lat,
        elng: r.entrance?.lng ?? null,
        elat: r.entrance?.lat ?? null,
        acc: r.accessibility,
        observed: r.observedAt,
        verified: r.verifiedAt,
        stype: r.sourceType,
      }));
      await c.query(
        `insert into fac_in
         select r->>'ref', r->>'pid', r->>'type', r->>'name',
                st_setsrid(st_makepoint((r->>'lng')::float8, (r->>'lat')::float8), 4326),
                case when r->>'elng' is not null
                     then st_setsrid(st_makepoint((r->>'elng')::float8, (r->>'elat')::float8), 4326) end,
                r->'acc', (r->>'observed')::date, (r->>'verified')::date, r->>'stype', false
           from jsonb_array_elements($1::jsonb) r`,
        [JSON.stringify(payload)],
      );
      await c.query(
        `update fac_in i set inside = st_dwithin(g.boundary::geography, i.geom::geography, g.service_buffer_m)
           from core.region g where g.id = $1`,
        [regionId],
      );
      const outside = Number(
        (await c.query<{ n: string }>('select count(*) as n from fac_in where not inside')).rows[0]!
          .n,
      );
      const changed = await c.query(
        `update core.facility f
            set type = i.type, name = i.name, geom = i.geom, entrance_geom = i.entrance_geom,
                accessibility = i.accessibility, observed_at = i.observed_at, verified_at = i.verified_at,
                source_type = i.source_type, status = 'ACTIVE', updated_at = now()
           from fac_in i
          where i.inside and f.region_id = $1 and f.source_ref = i.source_ref
            and (f.type is distinct from i.type or f.name is distinct from i.name
                 or f.accessibility is distinct from i.accessibility
                 or f.observed_at is distinct from i.observed_at or f.verified_at is distinct from i.verified_at
                 or f.source_type is distinct from i.source_type or f.status <> 'ACTIVE'
                 or not st_equals(f.geom, i.geom)
                 or coalesce(st_astext(f.entrance_geom), '') <> coalesce(st_astext(i.entrance_geom), ''))`,
        [regionId],
      );
      const inserted = await c.query(
        `insert into core.facility (public_id, region_id, type, name, geom, entrance_geom, accessibility,
                                    source_type, source_ref, observed_at, verified_at, status, is_demo)
         select i.public_id, $1, i.type, i.name, i.geom, i.entrance_geom, i.accessibility,
                i.source_type, i.source_ref, i.observed_at, i.verified_at, 'ACTIVE', false
           from fac_in i
          where i.inside
            and not exists (select 1 from core.facility f where f.region_id = $1 and f.source_ref = i.source_ref)`,
        [regionId],
      );
      let deactivated = 0;
      if (!partial) {
        const result = await c.query(
          `update core.facility f set status = 'INACTIVE', updated_at = now()
            where f.region_id = $1 and f.source_ref like $2 and f.status = 'ACTIVE'
              and not exists (select 1 from fac_in i where i.inside and i.source_ref = f.source_ref)`,
          [regionId, `${input.profile}:%`],
        );
        deactivated = result.rowCount ?? 0;
      }
      const kept = await c.query<{ type: string; n: string; stale: string }>(
        `select type, count(*) as n, count(*) filter (where observed_at < $1::date) as stale
           from fac_in where inside group by type`,
        [monthsBefore(now, 12)],
      );
      const insideCount = norm.rows.length - outside;
      const by_type: Record<string, number> = {};
      let stale = 0;
      for (const r of kept.rows) {
        by_type[r.type] = Number(r.n);
        stale += Number(r.stale);
      }
      const s: FacilityImportStats = {
        ...base,
        outside_area: outside,
        inserted: inserted.rowCount ?? 0,
        updated: changed.rowCount ?? 0,
        unchanged: insideCount - (inserted.rowCount ?? 0) - (changed.rowCount ?? 0),
        deactivated,
        stale,
        by_type,
      };
      return s;
    });
    await pool.query(
      `update ops.ingest_run set status = 'SUCCEEDED', finished_at = now(), record_count = $2, stats = $3
        where id = $1`,
      [
        runId,
        stats.inserted + stats.updated,
        JSON.stringify({
          ...stats,
          region: input.regionCode,
          input_sha: sum,
          encoding: input.encoding ?? null,
        }),
      ],
    );
    return { status: 'SUCCEEDED', ingestRunId: runId, stats };
  } catch (e) {
    await fail(e instanceof Error ? e.name : 'unknown');
    throw e;
  }
}
