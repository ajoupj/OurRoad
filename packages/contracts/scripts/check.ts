import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import {
  DEFAULT_CLIENT_POLICY,
  ENDPOINTS,
  PROBLEM_SCHEMA,
  PROBLEMS,
  problemType,
  renderOpenApi,
} from '../src/index.ts';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const problems: string[] = [];

const committed = readFileSync(dir('../openapi/openapi.json'), 'utf8').replace(/\r\n/g, '\n');
if (committed !== renderOpenApi()) {
  problems.push(
    'openapi/openapi.json이 최신이 아니다 — `pnpm -F @modu/contracts openapi`로 재생성해 커밋',
  );
}

const files = readdirSync(dir('../examples'))
  .filter((f) => f.endsWith('.json'))
  .sort();
for (const file of files) {
  const data: unknown = JSON.parse(readFileSync(dir(`../examples/${file}`), 'utf8'));
  let schema: z.ZodType | undefined;
  const m = /^(API-\d{3})\.(request|response)\.json$/.exec(file);
  if (m) {
    const eps = ENDPOINTS.filter(
      (e) =>
        e.apiId === m[1] &&
        (m[2] === 'request'
          ? 'body' in e || 'multipart' in e
          : 'schema' in e.success && e.success.schema !== undefined),
    );
    if (eps.length !== 1) {
      problems.push(`${file}: ${m[1]} 엔드포인트가 ${eps.length}개 — 예시 대상을 특정할 수 없다`);
      continue;
    }
    const ep = eps[0]!;
    schema =
      m[2] === 'request'
        ? 'body' in ep
          ? ep.body
          : 'multipart' in ep
            ? ep.multipart.jsonSchema
            : undefined
        : 'schema' in ep.success
          ? ep.success.schema
          : undefined;
  } else if (/^problem\.[a-z-]+\.json$/.test(file)) {
    const slug = file.slice('problem.'.length, -'.json'.length) as keyof typeof PROBLEMS;
    const def = PROBLEMS[slug];
    const p = data as { type?: string; status?: number; title_key?: string };
    if (
      !def ||
      p.type !== problemType(slug) ||
      p.status !== def.status ||
      p.title_key !== def.title_key
    ) {
      problems.push(`${file}: type·status·title_key가 PROBLEMS['${slug}']와 다르다`);
    }
    schema = PROBLEM_SCHEMA;
  }
  if (!schema) {
    problems.push(`${file}: 대응하는 스키마가 없다(파일 이름 규칙 확인)`);
    continue;
  }
  const r = schema.safeParse(data);
  if (!r.success) {
    problems.push(
      `${file}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  }
}

const policyExample = readFileSync(dir('../examples/API-016.response.json'), 'utf8');
if (JSON.stringify(JSON.parse(policyExample)) !== JSON.stringify(DEFAULT_CLIENT_POLICY)) {
  problems.push(
    'src/policy-defaults.ts DEFAULT_CLIENT_POLICY가 examples/API-016.response.json과 다르다',
  );
}

if (problems.length) {
  console.error(`contracts check: 실패 ${problems.length}건`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`contracts check: OK — openapi.json 최신, 예시 ${files.length}개 스키마 통과`);
