import { fileURLToPath } from 'node:url';
import { PolicyValues, policyRuleViolations } from '../../packages/contracts/src/index.ts';
import { supabaseQuery, type QueryFn } from './supabase-migrate.mts';

export const LOCATION_KEYS = [
  'uncertain_accuracy_m',
  'jump_m',
  'jump_window_s',
  'recover_good_fixes',
] as const;
export type LocationKey = (typeof LOCATION_KEYS)[number];

export interface DemoPolicyOptions {
  location: Partial<Record<LocationKey, number>>;
  reason: string;
  apply: boolean;
  log?: (line: string) => void;
}

export interface DemoPolicyResult {
  from: string;
  to: string | null;
  changed: Record<string, { from: number; to: number }>;
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function parseLocationArgs(args: string[]): Partial<Record<LocationKey, number>> {
  const out: Partial<Record<LocationKey, number>> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--location') continue;
    const [k, v] = String(args[i + 1] ?? '').split('=');
    if (!LOCATION_KEYS.includes(k as LocationKey)) throw new Error(`unknown location key: ${k}`);
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`location.${k}: positive number`);
    out[k as LocationKey] = n;
  }
  return out;
}

export async function setDemoLocationPolicy(
  q: QueryFn,
  o: DemoPolicyOptions,
): Promise<DemoPolicyResult> {
  const log = o.log ?? console.log;
  const reason = o.reason.trim();
  if (reason.length < 5 || reason.length > 300) throw new Error('reason: 5~300 chars');
  if (reason.includes('$')) throw new Error('reason: no $');
  const keys = Object.keys(o.location) as LocationKey[];
  if (keys.length === 0) throw new Error('nothing to change (--location key=value)');
  for (const k of keys) if (!LOCATION_KEYS.includes(k)) throw new Error(`unknown key ${k}`);

  const rows = (await q('select version, values from ops.policy_version where is_active')) as {
    version: string;
    values: unknown;
  }[];
  const active = rows[0];
  if (!active) throw new Error('no active policy_version');
  const current = PolicyValues.parse(active.values);
  const next = PolicyValues.parse({
    ...current,
    location: { ...current.location, ...o.location },
  });
  const violations = policyRuleViolations(next);
  if (violations.length) throw new Error(`policy rule: ${violations.join('; ')}`);
  const changed: DemoPolicyResult['changed'] = {};
  for (const k of keys) {
    if (current.location[k] !== next.location[k])
      changed[`location.${k}`] = { from: current.location[k], to: next.location[k] };
  }
  log(`활성 정책 ${active.version}`);
  for (const [k, v] of Object.entries(changed)) log(`  ${k}: ${v.from} → ${v.to}`);
  if (Object.keys(changed).length === 0) {
    log('바뀌는 값 없음 — 쓰지 않음');
    return { from: active.version, to: null, changed };
  }
  if (!o.apply) {
    log('미리보기 — 쓰려면 --apply');
    return { from: active.version, to: null, changed };
  }
  const json = JSON.stringify(next);
  const summary = JSON.stringify({ based_on: active.version, tool: 'demo-policy', changed });
  await q(`do $policy$
declare d text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'); n int; v text;
begin
  perform 1 from ops.policy_version where is_active and version = ${lit(active.version)} for update;
  if not found then raise exception 'policy changed — reload'; end if;
  select coalesce(max(split_part(version, '.', 2)::int), 0) + 1 into n
    from ops.policy_version where split_part(version, '.', 1) = d;
  v := d || '.' || n;
  update ops.policy_version set is_active = false where is_active;
  insert into ops.policy_version (version, based_on, values, reason, created_by, is_active)
    values (v, ${lit(active.version)}, ${lit(json)}::jsonb, ${lit(reason)}, null, true);
  insert into ops.audit_log (action, target_type, target_id, summary)
    values ('POLICY_CREATED', 'policy_version', v, ${lit(summary)}::jsonb);
end
$policy$`);
  const after = (await q('select version from ops.policy_version where is_active')) as {
    version: string;
  }[];
  const to = after[0]?.version ?? null;
  log(`새 활성 정책 ${to} (based_on ${active.version})`);
  return { from: active.version, to, changed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const ri = args.indexOf('--reason');
  const reason = ri >= 0 ? (args[ri + 1] ?? '') : '';
  const valueIdx = new Set<number>();
  args.forEach((a, i) => {
    if (a === '--location' || a === '--reason') valueIdx.add(i + 1);
  });
  const name = args.find((a, i) => !a.startsWith('--') && !valueIdx.has(i));
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!name || !token || !reason) {
    console.error(
      '사용: SUPABASE_ACCESS_TOKEN=… pnpm run demo:policy -- <프로젝트 이름> --location uncertain_accuracy_m=100 [--location jump_m=100] --reason "…" [--apply]',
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
  const p = ((await res.json()) as { id: string; name: string }[]).find((x) => x.name === name);
  if (!p) {
    console.error(`프로젝트 '${name}' 없음`);
    process.exit(1);
  }
  await setDemoLocationPolicy(supabaseQuery(p.id, token), {
    location: parseLocationArgs(args),
    reason,
    apply: args.includes('--apply'),
  });
}
