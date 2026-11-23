import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { renderTokensCss, renderTokensModule } from '../src/build.ts';
import { renderRuntimeSourceModule } from '../src/map/build-runtime.ts';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const load = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(at(`../tokens/${name}.json`), 'utf8')) as Record<string, unknown>;
const sources = Object.fromEntries(
  ['color', 'color-high', 'typography', 'layout', 'map', 'haptics', 'text-scale'].map((n) => [
    n,
    load(n),
  ]),
);

const outputs: [string, string][] = [
  ['../src/generated/tokens.ts', renderTokensModule(sources)],
  ['../generated/tokens.css', renderTokensCss(sources)],
  ['../src/generated/map-runtime.ts', renderRuntimeSourceModule(at('../src/map/runtime.ts'))],
];

const check = process.argv.includes('--check');
let stale = 0;
for (const [rel, text] of outputs) {
  if (check) {
    let current = '';
    try {
      current = readFileSync(at(rel), 'utf8').replace(/\r\n/g, '\n');
    } catch {
      /* 무시 */
    }
    if (current !== text) {
      stale += 1;
      console.error(`최신 아님: ${rel.slice(3)} — pnpm -F @modu/ui build`);
    }
  } else {
    writeFileSync(at(rel), text);
    console.log(`생성: ${rel.slice(3)}`);
  }
}
process.exit(stale ? 1 : 0);
