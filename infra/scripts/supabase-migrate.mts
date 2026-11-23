import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const MIGRATIONS = join(ROOT, 'packages', 'db', 'migrations');

export interface MigrationFile {
  tag: string;
  when: number;
  hash: string;
  statements: string[];
}

export function readMigrations(dir = MIGRATIONS): MigrationFile[] {
  const journal = JSON.parse(readFileSync(join(dir, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string; when: number }[];
  };
  return journal.entries.map((e) => {
    const sql = readFileSync(join(dir, `${e.tag}.sql`), 'utf8');
    return {
      tag: e.tag,
      when: e.when,
      hash: createHash('sha256').update(sql).digest('hex'),
      statements: sql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean),
    };
  });
}

export interface Applied {
  hash: string;
  created_at: number;
}

export interface MigrationPlan {
  applied: string[];
  pending: MigrationFile[];
  mismatched: string[];
  unknown: number[];
}

export function planMigrations(files: MigrationFile[], applied: Applied[]): MigrationPlan {
  const byWhen = new Map(files.map((f) => [f.when, f]));
  const mismatched: string[] = [];
  const unknown: number[] = [];
  for (const a of applied) {
    const f = byWhen.get(Number(a.created_at));
    if (!f) unknown.push(Number(a.created_at));
    else if (f.hash !== a.hash) mismatched.push(f.tag);
  }
  const last = applied.reduce((m, a) => Math.max(m, Number(a.created_at)), -1);
  return {
    applied: files.filter((f) => f.when <= last).map((f) => f.tag),
    pending: files.filter((f) => f.when > last),
    mismatched,
    unknown,
  };
}

const HISTORY_DDL = `create schema if not exists drizzle;
create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint);`;

export function migrationSql(f: MigrationFile): string {
  if (!/^[0-9a-f]{64}$/.test(f.hash) || !Number.isSafeInteger(f.when))
    throw new Error('bad migration');
  return [
    'begin;',
    ...f.statements.map((s) => (s.endsWith(';') ? s : `${s};`)),
    `insert into drizzle.__drizzle_migrations (hash, created_at) values ('${f.hash}', ${f.when});`,
    'commit;',
  ].join('\n');
}

export type QueryFn = (sql: string) => Promise<unknown[]>;

export function supabaseQuery(projectRef: string, token: string, f: typeof fetch = fetch): QueryFn {
  return async (sql) => {
    const res = await f(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: sql }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`supabase query ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as unknown[];
  };
}

export async function migrate(
  query: QueryFn,
  opts: { apply: boolean; files?: MigrationFile[]; log?: (s: string) => void },
): Promise<MigrationPlan> {
  const log = opts.log ?? ((s: string) => console.log(s));
  const files = opts.files ?? readMigrations();
  const exists = (await query(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as ok`,
  )) as { ok: boolean }[];
  if (!exists[0]?.ok && opts.apply) await query(HISTORY_DDL);
  const applied =
    exists[0]?.ok || opts.apply
      ? ((await query(
          'select hash, created_at from drizzle.__drizzle_migrations order by created_at',
        )) as Applied[])
      : [];
  const plan = planMigrations(files, applied);
  log(
    `적용됨 ${plan.applied.length}개, 남음 ${plan.pending.length}개: ${plan.pending.map((p) => p.tag).join(', ') || '없음'}`,
  );
  if (plan.mismatched.length || plan.unknown.length) {
    throw new Error(
      `기록이 저장소와 다름 — 해시 불일치 ${plan.mismatched.join(', ') || '없음'}, 모르는 기록 ${plan.unknown.length}개. 멈춤`,
    );
  }
  if (!opts.apply) {
    log('미리보기만 했어요(--apply로 실행).');
    return plan;
  }
  for (const m of plan.pending) {
    await query(migrationSql(m));
    log(`적용 ${m.tag}`);
  }
  return plan;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const name = args.find((a) => !a.startsWith('--'));
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!name || !token) {
    console.error(
      '사용: SUPABASE_ACCESS_TOKEN=… pnpm run db:supabase-migrate -- <프로젝트 이름> [--apply]',
    );
    process.exit(2);
  }
  const res = await fetch('https://api.supabase.com/v1/projects', {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.error(`프로젝트 목록 ${res.status} — 토큰을 확인하세요.`);
    process.exit(1);
  }
  const projects = (await res.json()) as { id: string; name: string }[];
  const p = projects.find((x) => x.name === name);
  if (!p) {
    console.error(`프로젝트 '${name}' 없음(있는 것: ${projects.map((x) => x.name).join(', ')})`);
    process.exit(1);
  }
  await migrate(supabaseQuery(p.id, token), { apply: args.includes('--apply') });
}
