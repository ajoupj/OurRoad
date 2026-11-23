import { readFileSync } from 'node:fs';
import ts from 'typescript';

export function compileMapRuntime(source: string): string {
  const out = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2019,
      module: ts.ModuleKind.ESNext,
      removeComments: true,
      verbatimModuleSyntax: false,
      isolatedModules: true,
    },
    reportDiagnostics: false,
  }).outputText;
  const script = out
    .replace(/\r\n/g, '\n')
    .replace(/^export (?=(function|const|let|async function) )/gm, '')
    .replace(/^export \{\s*\};?\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (/^\s*(import|export)\b/m.test(script)) {
    throw new Error('runtime.ts에 실행 시 import/export가 남았다 — 타입 import만 쓸 것');
  }
  return script + '\n';
}

export function renderRuntimeSourceModule(runtimePath: string): string {
  const js = compileMapRuntime(readFileSync(runtimePath, 'utf8'));
  return [
    '// 생성물 — 손으로 고치지 않는다. 원천: packages/ui/src/map/runtime.ts (`pnpm -F @modu/ui build`).',
    '// 시민 앱 WebView HTML에 그대로 넣는 카카오맵 그리기 코드.',
    `export const MAP_RUNTIME_SOURCE = ${JSON.stringify(js)};`,
    '',
  ].join('\n');
}
