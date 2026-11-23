import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderOpenApi } from '../src/index.ts';

const out = fileURLToPath(new URL('../openapi/openapi.json', import.meta.url));
writeFileSync(out, renderOpenApi());
console.log('openapi/openapi.json 생성 완료');
