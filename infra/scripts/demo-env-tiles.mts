import { fileURLToPath } from 'node:url';
import type { ObjectStore } from '../../apps/api/src/platform/object-store.ts';
import { DEFAULT_MAX_BYTES } from './sql-batches.mts';
import { supabaseQuery, type QueryFn } from './supabase-migrate.mts';

export const TILE_BUCKET = 'modu-env-tiles';
export const ZOOM = { min: 12, max: 17 } as const;
export const COLLECTION: Record<'LST' | 'NDVI', string> = {
  LST: 'LANDSAT_C2_L2_ST',
  NDVI: 'SENTINEL2_L2A',
};
const PAD_DEG = 0.004;

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const CODE = /^[a-z0-9-]{2,40}$/;
const VERSION = /^[A-Za-z0-9._-]{1,64}$/;

export function tileRange(
  bbox: [number, number, number, number],
  z: number,
): { x0: number; x1: number; y0: number; y1: number } {
  const n = 2 ** z;
  const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat: number) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n);
  };
  return { x0: tx(bbox[0]), x1: tx(bbox[2]), y0: ty(bbox[3]), y1: ty(bbox[1]) };
}

export interface TileSet {
  metric: 'LST' | 'NDVI';
  collection: string;
  version: string;
  tiles: { key: string; body: Buffer }[];
}

export async function collectTiles(
  src: QueryFn,
  store: ObjectStore,
  o: { region: string; metric: 'LST' | 'NDVI'; bucket?: string },
): Promise<TileSet> {
  if (!CODE.test(o.region)) throw new Error('지역 코드 형식');
  const collection = COLLECTION[o.metric];
  const [row] = (await src(
    `select s.processing_version as v,
            (select st_xmin(e) from (select st_extent(pe.geom)::geometry e from core.ped_edge pe where pe.region_id = r.id) x) as x1,
            (select st_ymin(e) from (select st_extent(pe.geom)::geometry e from core.ped_edge pe where pe.region_id = r.id) x) as y1,
            (select st_xmax(e) from (select st_extent(pe.geom)::geometry e from core.ped_edge pe where pe.region_id = r.id) x) as x2,
            (select st_ymax(e) from (select st_extent(pe.geom)::geometry e from core.ped_edge pe where pe.region_id = r.id) x) as y2
       from core.satellite_scene s join core.region r on r.id = s.aoi_region_id
      where r.code = ${lit(o.region)} and s.collection = ${lit(collection)} and s.tiles_active
      limit 1`,
  )) as { v: string; x1: number; y1: number; x2: number; y2: number }[];
  if (!row) throw new Error(`원본에 ${o.metric} 활성 타일 버전이 없음`);
  if (!VERSION.test(row.v)) throw new Error('처리 버전 형식');
  const bbox: [number, number, number, number] = [
    Number(row.x1) - PAD_DEG,
    Number(row.y1) - PAD_DEG,
    Number(row.x2) + PAD_DEG,
    Number(row.y2) + PAD_DEG,
  ];
  const tiles: TileSet['tiles'] = [];
  for (let z = ZOOM.min; z <= ZOOM.max; z++) {
    const r = tileRange(bbox, z);
    for (let x = r.x0; x <= r.x1; x++) {
      for (let y = r.y0; y <= r.y1; y++) {
        const key = `env/${o.metric}/${row.v}/${z}/${x}/${y}.png`;
        const body = await store.get(o.bucket ?? TILE_BUCKET, key);
        if (body) tiles.push({ key, body });
      }
    }
  }
  return { metric: o.metric, collection, version: row.v, tiles };
}

export function uploadSql(tiles: TileSet['tiles'], bucket = TILE_BUCKET): string {
  const values = tiles.map(
    (t) =>
      `(${lit(bucket)}, ${lit(t.key)}, decode('${t.body.toString('hex')}', 'hex'), 'image/png')`,
  );
  return `begin;
insert into ops.blob_object (bucket, key, body, content_type) values ${values.join(',\n')}
  on conflict (bucket, key) do update set body = excluded.body, content_type = excluded.content_type;
commit;`;
}

export function activateSql(t: TileSet, region: string, bucket = TILE_BUCKET): string {
  const prefix = `env/${t.metric}/${t.version}/`;
  const rid = `(select id from core.region where code = ${lit(region)})`;
  return `begin;
do $g$ begin
  if not exists (select 1 from core.satellite_scene where aoi_region_id = ${rid} and collection = ${lit(t.collection)}
                 and processing_version = ${lit(t.version)}) then raise exception 'scene missing'; end if;
  if (select count(*) from ops.blob_object where bucket = ${lit(bucket)} and key like ${lit(`${prefix}%`)}) < ${t.tiles.length}
    then raise exception 'tiles missing'; end if;
end $g$;
update core.satellite_scene set tiles_active = false, updated_at = now()
 where aoi_region_id = ${rid} and collection = ${lit(t.collection)} and tiles_active and processing_version <> ${lit(t.version)};
update core.satellite_scene set tiles_active = true, tile_prefix = ${lit(prefix)}, updated_at = now()
 where aoi_region_id = ${rid} and collection = ${lit(t.collection)} and processing_version = ${lit(t.version)};
commit;`;
}

export async function pushTiles(
  dst: QueryFn,
  t: TileSet,
  o: {
    region: string;
    apply: boolean;
    batch?: number;
    maxBytes?: number;
    log?: (s: string) => void;
  },
): Promise<{ uploaded: number; activated: boolean }> {
  const log = o.log ?? console.log;
  if (!CODE.test(o.region)) throw new Error('지역 코드 형식');
  const bytes = t.tiles.reduce((a, x) => a + x.body.length, 0);
  log(`${t.metric} 버전 ${t.version}: 타일 ${t.tiles.length}장(${(bytes / 1024).toFixed(0)}KB)`);
  if (t.tiles.length === 0) throw new Error('올릴 타일이 없음 — 로컬 저장소를 확인하세요');
  const [scene] = (await dst(
    `select count(*)::int as n from core.satellite_scene s join core.region r on r.id = s.aoi_region_id
      where r.code = ${lit(o.region)} and s.collection = ${lit(t.collection)} and s.processing_version = ${lit(t.version)}`,
  )) as { n: number }[];
  if (!scene || scene.n === 0) {
    throw new Error('대상에 같은 처리 버전의 장면이 없음 — 먼저 demo:env-sync. 멈춤');
  }
  if (!o.apply) {
    log('미리보기만 했어요(--apply로 실행).');
    return { uploaded: 0, activated: false };
  }
  const maxCount = o.batch ?? 40;
  const maxBytes = o.maxBytes ?? DEFAULT_MAX_BYTES;
  let cur: TileSet['tiles'] = [];
  let curBytes = 0;
  const flush = async () => {
    if (cur.length) await dst(uploadSql(cur));
    cur = [];
    curBytes = 0;
  };
  for (const tile of t.tiles) {
    const hex = tile.body.length * 2 + 120;
    if (cur.length && (cur.length >= maxCount || curBytes + hex > maxBytes)) await flush();
    cur.push(tile);
    curBytes += hex;
  }
  await flush();
  await dst(activateSql(t, o.region));
  log(`올리고 활성으로 바꿨어요(${t.tiles.length}장).`);
  return { uploaded: t.tiles.length, activated: true };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const at = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  const region = at('--region');
  const metric = at('--metric');
  const name = args.find(
    (a, i) => !a.startsWith('--') && !['--region', '--metric'].includes(args[i - 1] ?? ''),
  );
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const local = process.env.DATABASE_URL;
  if (!name || !region || (metric !== 'LST' && metric !== 'NDVI') || !token || !local) {
    console.error(
      '사용: DATABASE_URL=<로컬 DB> OBJECT_STORE_*=<로컬 저장소> SUPABASE_ACCESS_TOKEN=… pnpm run demo:env-tiles -- <프로젝트 이름> --region <코드> --metric LST|NDVI [--apply]',
    );
    process.exit(2);
  }
  if (!['localhost', '127.0.0.1'].includes(new URL(local).hostname)) {
    console.error('원본 DATABASE_URL은 로컬 DB만');
    process.exit(2);
  }
  const endpoint = process.env.OBJECT_STORE_ENDPOINT;
  if (!endpoint || !['localhost', '127.0.0.1'].includes(new URL(endpoint).hostname)) {
    console.error('원본 OBJECT_STORE_ENDPOINT는 로컬 저장소만');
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
  const { createPool } = await import('../../packages/db/src/client.ts');
  const { createS3ObjectStore } = await import('../../apps/api/src/platform/object-store.ts');
  const pool = createPool({ connectionString: local });
  const store = createS3ObjectStore({
    endpoint,
    accessKeyId: process.env.OBJECT_STORE_ACCESS_KEY ?? '',
    secretAccessKey: process.env.OBJECT_STORE_SECRET_KEY ?? '',
    sseBuckets: [],
  });
  try {
    const src: QueryFn = async (sql) => (await pool.query(sql)).rows;
    const t = await collectTiles(src, store, {
      region,
      metric,
      bucket: process.env.OBJECT_STORE_BUCKET_ENV_TILES ?? TILE_BUCKET,
    });
    await pushTiles(supabaseQuery(p.id, token), t, { region, apply: args.includes('--apply') });
  } finally {
    await pool.end();
  }
}
