import { randomBytes } from 'node:crypto';
import { createS3ObjectStore } from '../../../apps/api/src/platform/object-store.ts';
import { parseConfig } from '../../../apps/api/src/platform/config.ts';
import { ENV_FILE } from '../shared/workspace.mjs';

process.loadEnvFile?.(ENV_FILE);
const c = parseConfig();
if (c.APP_ENV !== 'local' && c.APP_ENV !== 'test') throw new Error('로컬·시험 환경에서만 실행');
if (!c.OBJECT_STORE_ENDPOINT || !c.OBJECT_STORE_ACCESS_KEY || !c.OBJECT_STORE_SECRET_KEY)
  throw new Error('OBJECT_STORE_* 없음');
const store = createS3ObjectStore({
  endpoint: c.OBJECT_STORE_ENDPOINT,
  accessKeyId: c.OBJECT_STORE_ACCESS_KEY,
  secretAccessKey: c.OBJECT_STORE_SECRET_KEY,
  sseBuckets: [],
});
const results: [string, boolean][] = [];
for (const b of [c.OBJECT_STORE_BUCKET_QUARANTINE, c.OBJECT_STORE_BUCKET_REPORTS]) {
  await store.ensureBucket(b);
  results.push([`bucket ready: ${b}`, true]);
}
const key = `check/${randomBytes(6).toString('hex')}.bin`;
const body = randomBytes(1024);
await store.put(c.OBJECT_STORE_BUCKET_REPORTS, key, body, 'application/octet-stream');
const back = await store.get(c.OBJECT_STORE_BUCKET_REPORTS, key);
results.push(['signed put/get round trip', back !== null && back.equals(body)]);
const anon = await fetch(
  new URL(`/${c.OBJECT_STORE_BUCKET_REPORTS}/${key}`, c.OBJECT_STORE_ENDPOINT),
);
results.push([`unsigned GET rejected (status ${anon.status})`, anon.status === 403]);
await store.delete(c.OBJECT_STORE_BUCKET_REPORTS, key);
results.push([
  'signed delete → get null',
  (await store.get(c.OBJECT_STORE_BUCKET_REPORTS, key)) === null,
]);
for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
const failed = results.filter(([, ok]) => !ok).length;
console.log(
  `object-store-check: ${failed ? 'FAIL' : 'PASS'} (${results.length - failed}/${results.length})`,
);
process.exit(failed ? 1 : 0);
