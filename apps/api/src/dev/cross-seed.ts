import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syntheticPhoto } from '@modu/ai/testing';
import { createPool } from '@modu/db';
import { hashPassword } from '../platform/admin-crypto.ts';
import { parseConfig } from '../platform/config.ts';
import { ulid } from '../platform/ids.ts';

const config = parseConfig();
const host = new URL(config.DATABASE_URL).hostname;
if (config.APP_ENV !== 'local' || !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  process.stderr.write('로컬 DB(APP_ENV=local, 127.0.0.1)에서만 실행할 수 있어요.\n');
  process.exit(2);
}

const pool = createPool({ connectionString: config.DATABASE_URL });
const one = async (sql: string, params: unknown[] = []) =>
  Number((await pool.query<{ id: string }>(sql, params)).rows[0]!.id);

async function auditFor(regionCode: string): Promise<void> {
  const { rows } = await pool.query<{
    action: string;
    actor_role: string | null;
    target_type: string;
    target_id: string;
    summary: Record<string, unknown>;
  }>(
    `with r as (select id from core.region where code = $1),
          objs as (
            select public_id from core.report where region_id = (select id from r)
            union all select public_id from core.segment_issue where region_id = (select id from r)
            union all select a.public_id from core.improvement_action a
                        join core.segment_issue si on si.id = a.issue_id where si.region_id = (select id from r))
     select l.action, l.actor_role, l.target_type, l.target_id, l.summary
       from ops.audit_log l
      where l.target_id in (select public_id from objs)
      order by l.at, l.id`,
    [regionCode],
  );
  process.stdout.write(`${JSON.stringify(rows)}\n`);
}

async function seed(): Promise<void> {
  const now = Date.now();
  const stamp = now.toString(36);
  let lng0 = 0;
  let lat0 = 0;
  for (
    let k = Math.floor(now / 60_000) % 2500, tries = 0;
    tries < 2500;
    k = (k + 1) % 2500, tries++
  ) {
    lat0 = 36.0 + (k % 50) * 0.03;
    lng0 = 128.2 + Math.floor(k / 50) * 0.03;
    const busy = await pool.query(
      `select 1 from core.region where boundary is not null
         and st_dwithin(boundary::geography, st_setsrid(st_makepoint($1, $2), 4326)::geography, 3000) limit 1`,
      [lng0, lat0],
    );
    if (busy.rowCount === 0) break;
  }
  const d = 0.0016;
  const n = 0.0006;
  const regionCode = `x2e-${stamp}`;
  const regionId = await one(
    `insert into core.region (code, name, boundary, service_buffer_m)
     values ($1, 'x2e 가상 지역', st_multi(st_makeenvelope($2, $3, $4, $5, 4326)), 100) returning id`,
    [regionCode, lng0 - 0.002, lat0 - 0.002, lng0 + d + 0.002, lat0 + n + 0.002],
  );
  const orgId = await one(
    `insert into core.organization (region_id, name, kind) values ($1, 'x2e 가상 시청', 'MUNICIPALITY') returning id`,
    [regionId],
  );
  const email = `officer.${stamp}@example.invalid`;
  const password = randomBytes(12).toString('base64url');
  await pool.query(
    `insert into core.admin_user (public_id, organization_id, email, name, role, password_hash)
     values ($1, $2, $3, 'x2e officer', 'MUNI_OFFICER', $4)`,
    [`us_${ulid()}`, orgId, email, await hashPassword(password)],
  );

  const node = (lng: number, lat: number) =>
    one(
      'insert into core.ped_node (region_id, geom) values ($1, st_setsrid(st_makepoint($2, $3), 4326)) returning id',
      [regionId, lng, lat],
    );
  const O = { lng: lng0, lat: lat0 };
  const D = { lng: lng0 + d, lat: lat0 };
  const N1 = { lng: lng0, lat: lat0 + n };
  const N2 = { lng: lng0 + d, lat: lat0 + n };
  const ids = {
    O: await node(O.lng, O.lat),
    D: await node(D.lng, D.lat),
    N1: await node(N1.lng, N1.lat),
    N2: await node(N2.lng, N2.lat),
  };
  const group = (name: string, pts: { lng: number; lat: number }[]) =>
    one(
      `with line as (select st_setsrid(st_makeline(array[${pts.map((_, i) => `st_makepoint($${3 + i * 2}::float8, $${4 + i * 2}::float8)`).join(', ')}]), 4326) as g)
       insert into core.edge_group (public_id, region_id, name, geom, length_m, is_demo)
       select $1, $2, $${3 + pts.length * 2}, st_multi(line.g), st_length(line.g::geography), true from line returning id`,
      [`eg_${ulid()}`, regionId, ...pts.flatMap((p) => [p.lng, p.lat]), name],
    );
  const direct = await group('x2e 직선 보도', [O, D]);
  const detour = await group('x2e 우회 보도', [O, N1, N2, D]);
  const observed = new Date(now - 30 * 86_400_000).toISOString().slice(0, 10);
  const edge = async (
    eg: number,
    a: { lng: number; lat: number },
    b: { lng: number; lat: number },
    from: number,
    to: number,
  ) => {
    const id = await one(
      `with line as (select st_setsrid(st_makeline(st_makepoint($5::float8, $6::float8), st_makepoint($7::float8, $8::float8)), 4326) as g)
       insert into core.ped_edge (region_id, source, target, edge_group_id, geom, length_m, cost, reverse_cost,
                                  highway, is_steps, is_crossing, network_version)
       select $1, $2, $3, $4, line.g, st_length(line.g::geography), st_length(line.g::geography),
              st_length(line.g::geography), 'footway', false, false, 'x2e' from line returning id`,
      [regionId, from, to, eg, a.lng, a.lat, b.lng, b.lat],
    );
    for (const [attribute, value] of [
      ['PASSABLE', null],
      ['STAIRS', null],
      ['SLOPE', 1],
      ['KERB', 0.5],
      ['WIDTH', 2],
    ] as const) {
      await pool.query(
        `insert into core.edge_attribute_evidence (edge_id, attribute, value_num, status, source_type, source_ref,
                                                   observed_at, verified_at, confidence, is_demo)
         values ($1, $2, $3, 'CONFIRMED_OK', 'FIELD_SURVEY', $4, $5, $5, 'HIGH', true)`,
        [id, attribute, value, `field_survey_record:x2e-${stamp}-${id}`, observed],
      );
    }
  };
  await edge(direct, O, D, ids.O, ids.D);
  await edge(detour, O, N1, ids.O, ids.N1);
  await edge(detour, N1, N2, ids.N1, ids.N2);
  await edge(detour, N2, D, ids.N2, ids.D);
  await pool
    .query('refresh materialized view concurrently core.mv_edge_constraint_flags')
    .catch(() => pool.query('refresh materialized view core.mv_edge_constraint_flags'));

  const photoFile = join(tmpdir(), `modu-x2e-${stamp}.jpg`);
  writeFileSync(photoFile, await syntheticPhoto({ width: 800, height: 600 }), { mode: 0o600 });
  const file = process.env.E2E_CROSS_SEED_FILE || join(tmpdir(), 'modu-x2e-seed.json');
  writeFileSync(
    file,
    JSON.stringify(
      {
        region: regionCode,
        account: { email, password },
        origin: O,
        destination: D,
        report_point: { lng: lng0 + d / 2, lat: lat0 },
        segments: { direct: 'x2e 직선 보도', detour: 'x2e 우회 보도' },
        photo_file: photoFile,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  process.stdout.write(`교차 e2e 시드: 지역 ${regionCode} → ${file}\n`);
}

try {
  const i = process.argv.indexOf('--audit');
  if (i >= 0) await auditFor(process.argv[i + 1] ?? '');
  else await seed();
} finally {
  await pool.end();
}
