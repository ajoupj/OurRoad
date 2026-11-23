import { randomBytes } from 'node:crypto';
import { createPool } from '@modu/db';
import {
  encryptSecret,
  hashPassword,
  newTotpSecret,
  otpauthUri,
  parseTotpKey,
} from '../platform/admin-crypto.ts';
import { ulid } from '../platform/ids.ts';

const env = process.env;
const url = env.DATABASE_URL ?? '';
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
})();
if (env.APP_ENV !== 'local' || !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  process.stderr.write('로컬 DB(APP_ENV=local, 127.0.0.1)에서만 실행할 수 있어요.\n');
  process.exit(2);
}
const totpKey = parseTotpKey(env.ADMIN_TOTP_ENC_KEY);
if (!totpKey) {
  process.stderr.write(
    'ADMIN_TOTP_ENC_KEY(base64 32바이트)가 .env에 필요해요. `pnpm run bootstrap`으로 만드세요.\n',
  );
  process.exit(2);
}

const pool = createPool({ connectionString: url });
const one = async (sql: string, params: unknown[] = []) =>
  (await pool.query<{ id: string }>(sql, params)).rows[0]?.id;

try {
  const regionId =
    (await one(`select id from core.region where code = 'local-demo'`)) ??
    (await one(
      `insert into core.region (code, name, boundary, service_buffer_m)
       values ('local-demo', '로컬 시험 지역', st_multi(st_makeenvelope(127.020, 37.255, 127.040, 37.272, 4326)), 2000)
       returning id`,
    ));
  const org = async (name: string, kind: string) =>
    (await one('select id from core.organization where region_id = $1 and name = $2', [
      regionId,
      name,
    ])) ??
    (await one(
      'insert into core.organization (region_id, name, kind) values ($1, $2, $3) returning id',
      [regionId, name, kind],
    ));
  const ops = await org('로컬 운영팀', 'OPERATOR_TEAM');
  const city = await org('로컬 시험 시청', 'MUNICIPALITY');

  const accounts: [string, string, string | undefined][] = [
    ['operator.local@example.org', 'OPERATOR', ops],
    ['admin.local@example.org', 'MUNI_ADMIN', city],
    ['officer.local@example.org', 'MUNI_OFFICER', city],
    ['surveyor.local@example.org', 'FIELD_SURVEYOR', city],
    ['viewer.local@example.org', 'MUNI_VIEWER', city],
  ];
  const reset = process.argv.includes('--reset');
  for (const [email, role, orgId] of accounts) {
    const existing = await one('select id from core.admin_user where email = $1', [email]);
    const password = randomBytes(12).toString('base64url');
    const totp = role === 'OPERATOR' || role === 'MUNI_ADMIN' ? newTotpSecret() : null;
    if (existing && !reset) {
      process.stdout.write(`${email}: 이미 있어요(건너뜀 — 새 비밀번호는 --reset)\n`);
      continue;
    }
    if (existing) {
      await pool.query(
        `update core.admin_user set password_hash = $2, totp_secret_enc = $3, is_active = true, failed_logins = 0,
                locked_until = null where id = $1`,
        [existing, await hashPassword(password), totp ? encryptSecret(totpKey, totp) : null],
      );
      await pool.query(
        'update core.admin_session set revoked_at = now() where user_id = $1 and revoked_at is null',
        [existing],
      );
      process.stdout.write(`${email} (${role}) 새 비밀번호: ${password}\n`);
      if (totp) process.stdout.write(`  인증 앱 등록: ${otpauthUri(totp, email)}\n`);
      continue;
    }
    await pool.query(
      `insert into core.admin_user (public_id, organization_id, email, name, role, password_hash, totp_secret_enc)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        `us_${ulid()}`,
        orgId,
        email,
        `로컬 ${role}`,
        role,
        await hashPassword(password),
        totp ? encryptSecret(totpKey, totp) : null,
      ],
    );
    process.stdout.write(`${email} (${role}) 비밀번호: ${password}\n`);
    if (totp) process.stdout.write(`  인증 앱 등록: ${otpauthUri(totp, email)}\n`);
  }
  process.stdout.write(
    '위 비밀번호는 다시 보여 주지 않아요. 저장소·문서·채팅에 붙여 넣지 마세요.\n',
  );
} finally {
  await pool.end();
}
