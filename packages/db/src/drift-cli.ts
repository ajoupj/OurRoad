import { checkDrift } from './drift.ts';

const r = checkDrift();
if (!r.ok) {
  console.error(r.output);
  console.error(
    `[modu-db] drift 검사 실패: check exit ${r.checkExit}, generate exit ${r.generateExit}, 새 파일 ${r.newFiles.join(', ') || '없음'}`,
  );
  console.error(
    '스키마를 바꿨다면 `pnpm -F @modu/db db:generate --name <요약>`으로 마이그레이션을 만들어 커밋하세요.',
  );
  process.exit(1);
}
console.log('[modu-db] drift 0 — drizzle-kit check 통과, generate 결과 새 SQL 없음');
