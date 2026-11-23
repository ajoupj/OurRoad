import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syntheticPhoto } from '@modu/ai/testing';
import { createPool } from '@modu/db';
import { hashPassword } from '../platform/admin-crypto.ts';
import { parseConfig } from '../platform/config.ts';
import { ulid } from '../platform/ids.ts';
import { recomputePriorities } from '../priority/recompute.ts';
import { objectStoreFrom, reportBuckets } from '../reports/wiring.ts';

const config = parseConfig();
const host = new URL(config.DATABASE_URL).hostname;
if (config.APP_ENV !== 'local' || !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  process.stderr.write('로컬 DB(APP_ENV=local, 127.0.0.1)에서만 실행할 수 있어요.\n');
  process.exit(2);
}

const pool = createPool({ connectionString: config.DATABASE_URL });
const store = objectStoreFrom(config);
const buckets = reportBuckets(config);
const day = 86_400_000;
const now = Date.now();
const stamp = now.toString(36);
const one = async (sql: string, params: unknown[] = []) =>
  Number((await pool.query<{ id: string }>(sql, params)).rows[0]!.id);

let codeSeq = 0;
const code = () => {
  codeSeq += 1;
  return `R-${randomBytes(3).toString('hex').toUpperCase().slice(0, 4)}-${String(codeSeq).padStart(2, '0')}`;
};

try {
  const regionCode = `e2e-${stamp}`;
  const regionId = await one(
    `insert into core.region (code, name, boundary, service_buffer_m)
     values ($1, 'e2e 가상 지역', st_multi(st_makeenvelope(127.020, 37.255, 127.040, 37.272, 4326)), 2000) returning id`,
    [regionCode],
  );
  const orgId = await one(
    `insert into core.organization (region_id, name, kind) values ($1, 'e2e 가상 시청', 'MUNICIPALITY') returning id`,
    [regionId],
  );
  const accounts: Record<string, { email: string; password: string }> = {};
  for (const [key, role] of [
    ['officer', 'MUNI_OFFICER'],
    ['viewer', 'MUNI_VIEWER'],
  ] as const) {
    const email = `${key}.${stamp}@example.invalid`;
    const password = randomBytes(12).toString('base64url');
    await pool.query(
      `insert into core.admin_user (public_id, organization_id, email, name, role, password_hash)
       values ($1, $2, $3, $4, $5, $6)`,
      [`us_${ulid()}`, orgId, email, `e2e ${key}`, role, await hashPassword(password)],
    );
    accounts[key] = { email, password };
  }
  const edge = async (name: string, lng: number) =>
    one(
      `with line as (select st_setsrid(st_makeline(st_makepoint($3::float8, 37.2634), st_makepoint($3::float8, 37.2638)), 4326) as g)
       insert into core.edge_group (public_id, region_id, name, geom, length_m, is_demo)
       select $1, $2, $4, st_multi(line.g), st_length(line.g::geography), true from line returning id`,
      [`eg_${ulid()}`, regionId, lng, name],
    );
  const egA = await edge('e2e 팔달로 보도', 127.0287);
  const egB = await edge('e2e 정조로 보도', 127.0301);
  const egC = await edge('e2e 행궁로 보도', 127.0315);
  const pedEdge = new Map<number, number>();
  for (const [eg, lng] of [
    [egA, 127.0287],
    [egB, 127.0301],
    [egC, 127.0315],
  ] as const) {
    const a = await one(
      'insert into core.ped_node (region_id, geom) values ($1, st_setsrid(st_makepoint($2, 37.2634), 4326)) returning id',
      [regionId, lng],
    );
    const b = await one(
      'insert into core.ped_node (region_id, geom) values ($1, st_setsrid(st_makepoint($2, 37.2638), 4326)) returning id',
      [regionId, lng],
    );
    const pe = await one(
      `with line as (select st_setsrid(st_makeline(st_makepoint($5::float8, 37.2634), st_makepoint($5::float8, 37.2638)), 4326) as g)
       insert into core.ped_edge (region_id, source, target, edge_group_id, geom, length_m, cost, reverse_cost,
                                  highway, is_steps, is_crossing, network_version)
       select $1, $2, $3, $4, line.g, st_length(line.g::geography), st_length(line.g::geography),
              st_length(line.g::geography), 'footway', false, false, 'e2e' from line returning id`,
      [regionId, a, b, eg, lng],
    );
    pedEdge.set(eg, pe);
  }

  await pool.query(
    `insert into core.facility (public_id, region_id, type, name, geom, source_type, observed_at, verified_at, status, is_demo)
     values ($1, $2, 'TOILET_ACCESSIBLE', 'e2e 장애인 화장실', st_setsrid(st_makepoint(127.0294, 37.2640), 4326),
             'PUBLIC_DATA', '2026-10-01', '2026-10-02', 'ACTIVE', true)`,
    [`fc_${ulid()}`, regionId],
  );
  await pool.query(
    `insert into core.bus_station (station_id, region_id, name, geom, synced_at)
     values ($2, $1, 'e2e 정류장', st_setsrid(st_makepoint(127.0308, 37.2641), 4326), now())`,
    [regionId, `E2E_ST_${regionId}`],
  );
  for (const [i, pe] of [...pedEdge.values()].entries()) {
    await pool.query(
      `insert into core.edge_env_metric (edge_id, metric, value, percentile, observed_date_from, observed_date_to,
                                         method_version, is_demo)
       values ($1, 'LST_C', $2, $3, '2026-08-12', '2026-08-12', 'e2e-lst', true)`,
      [pe, 36 + i * 2, 0.2 + i * 0.3],
    );
  }

  const photo = await syntheticPhoto({ width: 800, height: 600 });
  const longNote =
    '보도블록이 들려서 휠체어 바퀴가 걸려요. 비가 오면 물이 고여 미끄럽고, 밤에는 가로등이 어두워 턱이 잘 보이지 않습니다. '.repeat(
      2,
    );
  const specs = [
    { key: 'uncertain', ai: 'UNCERTAIN', ageDays: 3, edge: egA },
    { key: 'failed', ai: 'FAILED', blur: 'FAILED', ageDays: 2, edge: egA },
    { key: 'classified', ai: 'CLASSIFIED', cat: 'KERB_GAP', ageDays: 5, edge: egA, note: longNote },
    { key: 'pending', ai: 'PENDING', ageDays: 1, edge: egB },
    {
      key: 'rejected',
      ai: 'CLASSIFIED',
      cat: 'OBSTRUCTION',
      ageDays: 6,
      edge: egB,
      status: 'REJECTED',
    },
    { key: 'twin', ai: 'CLASSIFIED', cat: 'KERB_GAP', ageDays: 4, edge: egA },
  ] as const;
  const made: Record<string, { id: number; report_id: string; public_code: string }> = {};
  for (const s of specs) {
    const client = await pool.connect();
    const publicId = `rp_${ulid()}`;
    const publicCode = code();
    const blur = 'blur' in s ? s.blur : 'BLURRED';
    const key = blur === 'BLURRED' ? `e2e/${publicId}.jpg` : null;
    const at = new Date(now - s.ageDays * day);
    try {
      await client.query('begin');
      const id = Number(
        (
          await client.query<{ id: string }>(
            `insert into core.report (public_id, public_code, region_id, client_report_id, geom, accuracy_m, location_source,
                                      edge_group_id, note, ai_status, ai_category, ai_confidence, ai_rationale_ko, ai_model,
                                      status, created_at, updated_at, observed_at, is_demo)
             values ($1, $2, $3, $4, st_setsrid(st_makepoint(127.0288, 37.2636), 4326), 9, 'GNSS', $5, $6, $7, $8, $9, $10,
                     $11, $12, $13, $13, $13, true) returning id`,
            [
              publicId,
              publicCode,
              regionId,
              randomUUID(),
              s.edge,
              'note' in s ? s.note : null,
              s.ai,
              'cat' in s ? s.cat : null,
              'cat' in s ? 0.86 : null,
              'cat' in s ? '보도 턱이 높아 보입니다' : null,
              s.ai === 'PENDING' ? null : 'claude-opus-5-5',
              'status' in s ? s.status : 'RECEIVED',
              at,
            ],
          )
        ).rows[0]!.id,
      );
      await client.query(
        `insert into core.report_photo (public_id, report_id, object_key, blur_status, exif_stripped, bytes, width, height)
         values ($1, $2, $3, $4, $5, $6, 800, 600)`,
        [
          `ph_${ulid()}`,
          id,
          store ? key : null,
          store ? blur : 'FAILED',
          blur === 'BLURRED' && !!store,
          photo.length,
        ],
      );
      await client.query(
        `insert into core.report_transition (report_id, from_status, to_status, actor_type, at) values ($1, null, 'RECEIVED', 'DEVICE', $2)`,
        [id, at],
      );
      await client.query('commit');
      if (store && key) await store.put(buckets.reports, key, photo, 'image/jpeg');
      made[s.key] = { id, report_id: publicId, public_code: publicCode };
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  }
  await pool.query('update core.report set duplicate_candidate_ids = $2 where id = $1', [
    made.classified!.id,
    [made.twin!.id],
  ]);

  const kerbIssue = `is_${ulid()}`;
  await pool.query(
    `insert into core.segment_issue (public_id, region_id, edge_group_id, category, status, report_count, is_demo)
     values ($1, $2, $3, 'KERB_GAP', 'OPEN', 1, true)`,
    [kerbIssue, regionId, egC],
  );

  const stairsIssue = `is_${ulid()}`;
  await pool.query(
    `insert into core.segment_issue (public_id, region_id, edge_group_id, category, status, report_count, is_demo)
     values ($1, $2, $3, 'STAIRS_STEP', 'OPEN', 1, true)`,
    [stairsIssue, regionId, egB],
  );
  const usageDays = [1, 5, 10].map((d) => new Date(now - d * day).toISOString().slice(0, 10));
  for (const [eg, perDay] of [
    [egA, 200],
    [egB, 20],
  ] as const) {
    for (const d of usageDays) {
      await pool.query(
        'insert into core.usage_daily_edge (day, edge_id, request_count) values ($1, $2, $3)',
        [d, pedEdge.get(eg), perDay],
      );
    }
  }
  for (const [eg, days] of [
    [egA, [1, 2, 5, 9]],
    [egB, [3]],
  ] as const) {
    for (const d of days) {
      await pool.query(
        'insert into ops.segment_passed_daily (edge_group_id, day, count) values ($1, $2, 1)',
        [eg, new Date(now - d * day).toISOString().slice(0, 10)],
      );
    }
  }
  await recomputePriorities(pool, regionId);

  const file = process.env.E2E_SEED_FILE || join(tmpdir(), 'modu-e2e-seed.json');
  writeFileSync(
    file,
    JSON.stringify(
      {
        region: regionCode,
        accounts,
        photo_store: Boolean(store),
        issues: { kerb: kerbIssue, stairs: stairsIssue },
        segments: { busy: 'e2e 팔달로 보도', quiet: 'e2e 정조로 보도' },
        reports: Object.fromEntries(
          Object.entries(made).map(([k, v]) => [
            k,
            { report_id: v.report_id, public_code: v.public_code },
          ]),
        ),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  process.stdout.write(
    `e2e 시드: 지역 ${regionCode}, 신고 ${Object.keys(made).length}건 → ${file}\n`,
  );
} finally {
  await pool.end();
}
