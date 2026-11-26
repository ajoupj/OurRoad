import { supabaseQuery, type QueryFn } from '../db/supabase-migrate.mts';
import { isMain } from '../shared/workspace.mjs';
import {
  DEFAULT_MAX_BYTES,
  insertBatches,
  nullableSqlNumber,
  nullableSqlText,
  sqlNumber,
  sqlText,
} from './sql-batches.mts';

export const NETWORK_VERSION = 'demo-busroad-v1';
export const SOURCE_OK = 'demo_busroad_ok';
export const SOURCE_RAW = 'demo_busroad_raw';
export const SUWON_BBOX: [number, number, number, number] = [127.0, 37.248, 127.052, 37.288];

const CODE = /^[a-z0-9-]{2,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface BuildOptions {
  region: string;
  bbox?: [number, number, number, number];
  observed: string;
}

export function buildSql(o: BuildOptions): string {
  if (!CODE.test(o.region)) throw new Error('지역 코드 형식');
  if (!DATE.test(o.observed)) throw new Error('날짜 형식');
  const [x1, y1, x2, y2] = (o.bbox ?? SUWON_BBOX).map(sqlNumber);
  const region = sqlText(o.region);
  const ver = sqlText(NETWORK_VERSION);
  const obs = sqlText(o.observed);
  return `begin;
set local statement_timeout = '600s';
do $g$ begin
  if not exists (select 1 from core.region where code = ${region}) then raise exception 'region not found'; end if;
  if exists (select 1 from core.ped_edge where network_version = ${ver}) then raise exception 'network already built'; end if;
end $g$;
insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok) values
  (${sqlText(SOURCE_OK)}, '시연용 가상 보행망(버스 노선 도로 모양)', '모두의 길(경기도 버스정보 노선 형상 기반)', '시연 전용 — 실제 보도 조사 아님', 'MANUAL', true),
  (${sqlText(SOURCE_RAW)}, '시연용 가상 보행망(미확인 구간)', '모두의 길(경기도 버스정보 노선 형상 기반)', '시연 전용 — 실제 보도 조사 아님', 'MANUAL', false)
  on conflict (key) do nothing;
create temp table _dn_env on commit drop as select st_makeenvelope(${x1}, ${y1}, ${x2}, ${y2}, 4326) as env;
create temp table _dn_lines on commit drop as
  select (st_dump(st_collectionextract(st_intersection(s.geom, b.env), 2))).geom as g
  from core.bus_route_shape s, _dn_env b where s.geom && b.env;
create temp table _dn_segs on commit drop as
  select row_number() over (order by st_x(st_startpoint(d.g)), st_y(st_startpoint(d.g)),
                                     st_x(st_endpoint(d.g)), st_y(st_endpoint(d.g)), st_length(d.g))::int as sid,
         st_transform(st_segmentize(st_simplifypreservetopology(d.g, 4.0), 40.0), 4326) as g
  from (select (st_dump(st_linemerge(u))).geom as g
          from (select st_union(st_snaptogrid(st_transform(g, 5186), 2.0)) as u from _dn_lines) x) d
  where st_length(d.g) >= 5;
alter table _dn_segs add column b int;
update _dn_segs set b = (('x' || substr(md5(st_astext(st_snaptogrid(g, 0.000001))), 1, 7))::bit(28)::int) % 100;
create temp table _dn_pts on commit drop as
  select s.sid, p.path[1] as idx, st_snaptogrid(p.geom, 0.0000001) as pt,
         encode(st_asbinary(st_snaptogrid(p.geom, 0.0000001)), 'hex') as pk
  from _dn_segs s, st_dumppoints(s.g) p;
create temp table _dn_nodes on commit drop as
  select row_number() over (order by st_x(pt), st_y(pt))::int as k, pt, pk
  from (select distinct on (pk) pt, pk from _dn_pts order by pk) d;
create temp table _dn_base on commit drop as
  select (select id from core.region where code = ${region}) as rid,
         coalesce((select max(id) from core.ped_node), 0) as node0,
         coalesce((select max(id) from core.edge_group), 0) as group0;
insert into core.ped_node (region_id, geom, is_demo)
  select b.rid, n.pt, true from _dn_nodes n, _dn_base b order by n.k;
create temp table _dn_nodemap on commit drop as
  select n.pt, n.pk, p.id from _dn_base b
  join core.ped_node p on p.id > b.node0 and p.region_id = b.rid
  join _dn_nodes n on n.pk = encode(st_asbinary(p.geom), 'hex');
insert into core.edge_group (public_id, region_id, name, geom, length_m, is_demo)
  select 'eg_DEMB' || lpad(s.sid::text, 22, '0'), b.rid, '시연 가상 보행로 ' || s.sid, st_multi(s.g),
         st_length(s.g::geography), true
  from _dn_segs s, _dn_base b order by s.sid;
create temp table _dn_edges on commit drop as
  select a.sid, a.idx, na.id as source, nb.id as target, st_makeline(a.pt, c.pt) as g,
         st_length(st_makeline(a.pt, c.pt)::geography) as len
  from _dn_pts a join _dn_pts c on c.sid = a.sid and c.idx = a.idx + 1
  join _dn_nodemap na on na.pk = a.pk join _dn_nodemap nb on nb.pk = c.pk
  where na.id <> nb.id;
insert into core.ped_edge (region_id, source, target, edge_group_id, geom, length_m, cost, reverse_cost,
                           highway, network_version, is_demo)
  select b.rid, e.source, e.target, g.id, e.g, e.len, e.len, e.len, 'footway', ${ver}, true
  from _dn_edges e, _dn_base b, core.edge_group g
  where g.public_id = 'eg_DEMB' || lpad(e.sid::text, 22, '0') and e.len > 0.5
  order by e.sid, e.idx;
-- 기존 시연 시험망(사다리 등)과 새 도로망 잇기: 기존 노드마다 60m 안 가장 가까운 새 노드로 가상 연결로 1개(근거 OK).
create temp table _dn_conn on commit drop as
  select row_number() over (order by c.old_id)::int as cid, c.old_id, c.new_id, c.g, c.d
  from (select distinct on (o.id) o.id as old_id, nm.id as new_id, st_makeline(o.geom, nm.pt) as g,
               st_distance(o.geom::geography, nm.pt::geography) as d
          from core.ped_node o, _dn_base b, _dn_nodemap nm
         where o.region_id = b.rid and o.id <= b.node0 and st_dwithin(o.geom::geography, nm.pt::geography, 60)
         order by o.id, st_distance(o.geom::geography, nm.pt::geography)) c
  where c.d > 0.5;
insert into core.edge_group (public_id, region_id, name, geom, length_m, is_demo)
  select 'eg_DEMC' || lpad(c.cid::text, 22, '0'), b.rid, '시연 가상 연결로 ' || c.cid, st_multi(c.g), c.d, true
  from _dn_conn c, _dn_base b order by c.cid;
insert into core.ped_edge (region_id, source, target, edge_group_id, geom, length_m, cost, reverse_cost,
                           highway, network_version, is_demo)
  select b.rid, c.old_id, c.new_id, g.id, c.g, c.d, c.d, c.d, 'footway', ${ver}, true
  from _dn_conn c, _dn_base b, core.edge_group g
  where g.public_id = 'eg_DEMC' || lpad(c.cid::text, 22, '0') order by c.cid;
insert into _dn_segs (sid, g, b)
  select 100000 + c.cid, c.g, 50 from _dn_conn c;
with ed as (
  select pe.id, s.sid, s.b, st_length(s.g::geography) as glen
  from core.ped_edge pe join core.edge_group g on g.id = pe.edge_group_id
  join _dn_segs s on g.public_id = case when s.sid > 100000 then 'eg_DEMC' || lpad((s.sid - 100000)::text, 22, '0')
                                          else 'eg_DEMB' || lpad(s.sid::text, 22, '0') end
  where pe.network_version = ${ver}
), rows as (
  select id, 'PASSABLE' as attribute, null::float8 as v, 'CONFIRMED_OK' as status,
         case when b < 2 then ${sqlText(SOURCE_RAW)} else ${sqlText(SOURCE_OK)} end as src, sid from ed
  union all select id, 'STAIRS', null, case when b = 9 and glen < 60 then 'CONFIRMED_VIOLATION' else 'CONFIRMED_OK' end, ${sqlText(SOURCE_OK)}, sid from ed where b >= 2
  union all select id, 'SLOPE', case when b between 2 and 4 then 7.5 else 0.5 + (b % 40) / 10.0 end,
                   case when b between 2 and 4 then 'CONFIRMED_VIOLATION' else 'CONFIRMED_OK' end, ${sqlText(SOURCE_OK)}, sid from ed where b >= 2
  union all select id, 'KERB', case when b between 5 and 6 then 3.0 else 0.5 end,
                   case when b between 5 and 6 then 'CONFIRMED_VIOLATION' else 'CONFIRMED_OK' end, ${sqlText(SOURCE_OK)}, sid from ed where b >= 2
  union all select id, 'WIDTH', case when b between 7 and 8 then 1.0 else 1.5 + (b % 15) / 10.0 end,
                   case when b between 7 and 8 then 'CONFIRMED_VIOLATION' else 'CONFIRMED_OK' end, ${sqlText(SOURCE_OK)}, sid from ed where b >= 2
)
insert into core.edge_attribute_evidence (edge_id, attribute, value_num, status, source_type, source_ref,
                                          observed_at, verified_at, confidence, is_demo)
  select id, attribute, v, status, 'PUBLIC_DATA', 'data_source:' || src || ':' || sid, ${obs}::date, ${obs}::date, 'MEDIUM', true
  from rows order by id, attribute;
update core.region r set boundary = st_multi(st_envelope(st_collect(r.boundary, b.env))), updated_at = now()
  from _dn_env b where r.code = ${region};
refresh materialized view core.mv_edge_constraint_flags;
commit;`;
}

export interface NetworkCounts {
  nodes: number;
  groups: number;
  edges: number;
  evidence: number;
  km: number;
}

export async function countNetwork(q: QueryFn): Promise<NetworkCounts> {
  const [r] = (await q(
    `select (select count(distinct n) from core.ped_edge pe, unnest(array[pe.source, pe.target]) n where pe.network_version = ${sqlText(NETWORK_VERSION)})::int as nodes,
            (select count(distinct edge_group_id) from core.ped_edge where network_version = ${sqlText(NETWORK_VERSION)})::int as groups,
            (select count(*) from core.ped_edge where network_version = ${sqlText(NETWORK_VERSION)})::int as edges,
            (select count(*) from core.edge_attribute_evidence e join core.ped_edge pe on pe.id = e.edge_id where pe.network_version = ${sqlText(NETWORK_VERSION)})::int as evidence,
            coalesce((select round((sum(length_m) / 1000)::numeric, 1) from core.ped_edge where network_version = ${sqlText(NETWORK_VERSION)}), 0)::float8 as km`,
  )) as NetworkCounts[];
  return r!;
}

export async function build(
  q: QueryFn,
  o: BuildOptions & { apply: boolean; log?: (s: string) => void },
): Promise<NetworkCounts | null> {
  const log = o.log ?? console.log;
  const [x1, y1, x2, y2] = o.bbox ?? SUWON_BBOX;
  const [pre] = (await q(
    `select count(*)::int as shapes from core.bus_route_shape where geom && st_makeenvelope(${sqlNumber(x1)}, ${sqlNumber(y1)}, ${sqlNumber(x2)}, ${sqlNumber(y2)}, 4326)`,
  )) as { shapes: number }[];
  log(`사각형 안 버스 노선 형상 ${pre!.shapes}개`);
  if (!o.apply) {
    log('미리보기만 했어요(--apply로 실행).');
    return null;
  }
  await q(buildSql(o));
  const c = await countNetwork(q);
  log(
    `지었어요: 노드 ${c.nodes}, 구간 ${c.groups}, 간선 ${c.edges}(${c.km}km), 근거 ${c.evidence}`,
  );
  return c;
}

interface Snap {
  boundary: string;
  sources: {
    key: string;
    name: string;
    provider: string;
    license: string;
    refresh_policy: string | null;
    accepted_for_ok: boolean;
  }[];
  nodes: { id: string; wkt: string }[];
  oldNodes: { id: string; wkt: string }[];
  groups: { id: string; public_id: string; name: string; wkt: string; length_m: number }[];
  edges: {
    id: string;
    source: string;
    target: string;
    edge_group_id: string;
    wkt: string;
    length_m: number;
    cost: number;
    reverse_cost: number;
    highway: string;
  }[];
  evidence: {
    edge_id: string;
    attribute: string;
    value_num: number | null;
    status: string;
    source_type: string;
    source_ref: string;
    observed_at: string;
    verified_at: string | null;
    confidence: string;
  }[];
}

async function snapshot(q: QueryFn, region: string): Promise<Snap> {
  const ver = sqlText(NETWORK_VERSION);
  const [b] = (await q(
    `select st_astext(boundary) as boundary from core.region where code = ${sqlText(region)}`,
  )) as { boundary: string }[];
  if (!b) throw new Error(`원본에 지역 ${region} 없음`);
  return {
    boundary: b.boundary,
    sources: (await q(
      `select key, name, provider, license, refresh_policy, accepted_for_ok from ops.data_source
        where key in (${sqlText(SOURCE_OK)}, ${sqlText(SOURCE_RAW)}) order by key`,
    )) as Snap['sources'],
    nodes: (await q(
      `select n.id::text as id, st_astext(n.geom) as wkt from core.ped_node n
        where n.id in (select source from core.ped_edge where network_version = ${ver}
                       union select target from core.ped_edge where network_version = ${ver})
          and n.id not in (select pe.source from core.ped_edge pe join core.edge_group g on g.id = pe.edge_group_id
                            where pe.network_version = ${ver} and g.public_id like 'eg_DEMC%') order by n.id`,
    )) as Snap['nodes'],
    oldNodes: (await q(
      `select distinct pe.source::text as id, st_astext(n.geom) as wkt
         from core.ped_edge pe join core.edge_group g on g.id = pe.edge_group_id join core.ped_node n on n.id = pe.source
        where pe.network_version = ${ver} and g.public_id like 'eg_DEMC%' order by 1`,
    )) as Snap['oldNodes'],
    groups: (await q(
      `select g.id::text as id, g.public_id, g.name, st_astext(g.geom) as wkt, g.length_m from core.edge_group g
        where g.id in (select edge_group_id from core.ped_edge where network_version = ${ver}) order by g.id`,
    )) as Snap['groups'],
    edges: (await q(
      `select id::text as id, source::text as source, target::text as target, edge_group_id::text as edge_group_id,
              st_astext(geom) as wkt, length_m, cost, reverse_cost, highway
         from core.ped_edge where network_version = ${ver} order by id`,
    )) as Snap['edges'],
    evidence: (await q(
      `select e.edge_id::text as edge_id, e.attribute, e.value_num, e.status, e.source_type, e.source_ref,
              to_char(e.observed_at, 'YYYY-MM-DD') as observed_at, to_char(e.verified_at, 'YYYY-MM-DD') as verified_at, e.confidence
         from core.edge_attribute_evidence e join core.ped_edge pe on pe.id = e.edge_id
        where pe.network_version = ${ver} order by e.edge_id, e.attribute`,
    )) as Snap['evidence'],
  };
}

const ID = /^\d+$/;
const ids = (xs: { id: string }[]) => xs.map((x) => (ID.test(x.id) ? x.id : '0')).join(',') || '0';

export function copyBatches(s: Snap, region: string, maxBytes = DEFAULT_MAX_BYTES): string[] {
  const rid = `(select id from core.region where code = ${sqlText(region)})`;
  const ver = sqlText(NETWORK_VERSION);
  const first = [
    'begin;',
    `do $g$ begin
  if not exists (select 1 from core.region where code = ${sqlText(region)}) then raise exception 'region not found'; end if;
  if exists (select 1 from core.ped_edge where network_version = ${ver}) then raise exception 'network already copied'; end if;
  if exists (select 1 from core.ped_node where id in (${ids(s.nodes)})) or exists (select 1 from core.edge_group where id in (${ids(s.groups)}))
     or exists (select 1 from core.ped_edge where id in (${ids(s.edges)})) then raise exception 'ids already used'; end if;
  if (select count(*) from core.ped_node where id in (${ids(s.oldNodes)})) <> ${s.oldNodes.length} then raise exception 'old nodes missing'; end if;
end $g$;`,
  ];
  if (s.sources.length > 0) {
    first.push(
      `insert into ops.data_source (key, name, provider, license, refresh_policy, accepted_for_ok) values ${s.sources
        .map(
          (x) =>
            `(${sqlText(x.key)}, ${sqlText(x.name)}, ${sqlText(x.provider)}, ${sqlText(x.license)}, ${nullableSqlText(x.refresh_policy)}, ${x.accepted_for_ok ? 'true' : 'false'})`,
        )
        .join(', ')} on conflict (key) do nothing;`,
    );
  }
  first.push('commit;');
  const out = [first.join('\n')];
  out.push(
    ...insertBatches(
      'insert into core.ped_node (id, region_id, geom, is_demo) overriding system value values',
      s.nodes.map((x) => `(${x.id}, ${rid}, st_geomfromtext(${sqlText(x.wkt)}, 4326), true)`),
      '',
      maxBytes,
    ),
    ...insertBatches(
      'insert into core.edge_group (id, public_id, region_id, name, geom, length_m, is_demo) overriding system value values',
      s.groups.map(
        (x) =>
          `(${x.id}, ${sqlText(x.public_id)}, ${rid}, ${sqlText(x.name)}, st_geomfromtext(${sqlText(x.wkt)}, 4326), ${nullableSqlNumber(x.length_m)}, true)`,
      ),
      '',
      maxBytes,
    ),
    ...insertBatches(
      'insert into core.ped_edge (id, region_id, source, target, edge_group_id, geom, length_m, cost, reverse_cost, highway, network_version, is_demo) overriding system value values',
      s.edges.map(
        (x) =>
          `(${x.id}, ${rid}, ${x.source}, ${x.target}, ${x.edge_group_id}, st_geomfromtext(${sqlText(x.wkt)}, 4326), ${nullableSqlNumber(x.length_m)}, ${nullableSqlNumber(x.cost)}, ${nullableSqlNumber(x.reverse_cost)}, ${sqlText(x.highway)}, ${ver}, true)`,
      ),
      '',
      maxBytes,
    ),
    ...insertBatches(
      'insert into core.edge_attribute_evidence (edge_id, attribute, value_num, status, source_type, source_ref, observed_at, verified_at, confidence, is_demo) values',
      s.evidence.map(
        (x) =>
          `(${ID.test(x.edge_id) ? x.edge_id : '0'}, ${sqlText(x.attribute)}, ${nullableSqlNumber(x.value_num)}, ${sqlText(x.status)}, ${sqlText(x.source_type)}, ${sqlText(x.source_ref)}, ${sqlText(x.observed_at)}::date, ${x.verified_at ? `${sqlText(x.verified_at)}::date` : 'null'}, ${sqlText(x.confidence)}, true)`,
      ),
      '',
      maxBytes,
    ),
  );
  out.push(
    [
      'begin;',
      ...['ped_node', 'edge_group', 'ped_edge'].map(
        (t) =>
          `select setval(pg_get_serial_sequence('core.${t}', 'id'), greatest((select max(id) from core.${t}), 1));`,
      ),
      `update core.region set boundary = st_multi(st_geomfromtext(${sqlText(s.boundary)}, 4326)), updated_at = now() where code = ${sqlText(region)};`,
      'refresh materialized view core.mv_edge_constraint_flags;',
      'commit;',
    ].join('\n'),
  );
  return out;
}

export async function copyNetwork(
  src: QueryFn,
  dst: QueryFn,
  o: { region: string; apply: boolean; maxBytes?: number; log?: (s: string) => void },
): Promise<NetworkCounts | null> {
  const log = o.log ?? console.log;
  if (!CODE.test(o.region)) throw new Error('지역 코드 형식');
  const s = await snapshot(src, o.region);
  if (s.edges.length === 0) throw new Error('원본에 지은 가상 보행망이 없어요(먼저 build)');
  log(
    `원본: 노드 ${s.nodes.length}, 구간 ${s.groups.length}, 간선 ${s.edges.length}, 근거 ${s.evidence.length}`,
  );
  if (!o.apply) {
    log('미리보기만 했어요(--apply로 실행).');
    return null;
  }
  const batches = copyBatches(s, o.region, o.maxBytes);
  for (const [i, b] of batches.entries()) {
    try {
      await dst(b);
    } catch (e) {
      throw new Error(`묶음 ${i + 1}/${batches.length}에서 멈춤: ${(e as Error).message}`, {
        cause: e,
      });
    }
  }
  const c = await countNetwork(dst);
  log(
    `옮겼어요: 노드 ${c.nodes}, 구간 ${c.groups}, 간선 ${c.edges}(${c.km}km), 근거 ${c.evidence}`,
  );
  return c;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const mode = args[0];
  const ri = args.indexOf('--region');
  const region = ri >= 0 ? args[ri + 1] : undefined;
  const apply = args.includes('--apply');
  const local = process.env.DATABASE_URL;
  const usage =
    '루트 .env에 로컬 DATABASE_URL을 지정하고 복사할 때는 SUPABASE_ACCESS_TOKEN을 설정하세요.\n' +
    'pnpm run demo:network -- build --region <코드> [--apply]\n' +
    'pnpm run demo:network -- copy <프로젝트 이름> --region <코드> [--apply]';
  if (!region || !local || !['build', 'copy'].includes(mode ?? '')) {
    console.error(usage);
    process.exit(2);
  }
  if (!['localhost', '127.0.0.1'].includes(new URL(local).hostname)) {
    console.error('DATABASE_URL은 로컬 DB만');
    process.exit(2);
  }
  const { createPool } = await import('../../../packages/db/src/client.ts');
  const pool = createPool({ connectionString: local });
  const lq: QueryFn = async (sql) => {
    const r = (await pool.query(sql)) as unknown as { rows: unknown[] } | { rows: unknown[] }[];
    return Array.isArray(r) ? (r.at(-1)?.rows ?? []) : r.rows;
  };
  try {
    if (mode === 'build') {
      const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
      await build(lq, { region, observed: today, apply });
    } else {
      const name = args[1];
      const token = process.env.SUPABASE_ACCESS_TOKEN;
      if (!name || name.startsWith('--') || !token) {
        console.error(usage);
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
      await copyNetwork(lq, supabaseQuery(p.id, token), { region, apply });
    }
  } finally {
    await pool.end();
  }
}
