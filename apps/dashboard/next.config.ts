import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import type { NextConfig } from 'next';

function kakaoMapJsKey(): string {
  if (process.env.KAKAO_MAP_JS_KEY) return process.env.KAKAO_MAP_JS_KEY;
  const file = join(process.cwd(), '..', '..', '.env');
  if (!existsSync(file)) return '';
  return parseEnv(readFileSync(file, 'utf8')).KAKAO_MAP_JS_KEY ?? '';
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  env: { NEXT_PUBLIC_KAKAO_MAP_JS_KEY: kakaoMapJsKey() },
};

export default nextConfig;
