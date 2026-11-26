import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import configureExpo from '../app.config.ts';

const env = {
  KAKAO_MAP_JS_KEY: 'public-web-map-fixture',
  KAKAO_MAP_WEBVIEW_JS_KEY: 'native-webview-map-fixture',
  OURROAD_NATIVE_GBIS_CLIENT_KEY: 'native-gbis-fixture',
  OURROAD_NATIVE_TAGO_CLIENT_KEY: '',
  OURROAD_NATIVE_SEOUL_SUBWAY_CLIENT_KEY: '',
  GBIS_SERVICE_KEY: 'server-gbis-fixture',
  TAGO_SERVICE_KEY: 'server-tago-fixture',
  SEOUL_SUBWAY_API_KEY: 'server-seoul-fixture',
  OURROAD_ANDROID_QA_REUSE_SERVER_TRANSIT_KEYS: '1',
  OURROAD_REQUIRE_NATIVE_TRANSIT: '1',
};

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ourroad-expo-config-'));
  writeFileSync(
    join(root, '.env'),
    Object.entries(env)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  );
  for (const name of [...Object.keys(env), 'EAS_BUILD_PLATFORM']) vi.stubEnv(name, undefined);
  vi.stubEnv('OURROAD_ANDROID_QA', 'release');
  vi.stubEnv('OURROAD_EXPO_NATIVE_BUILD', '1');
  vi.stubEnv('OURROAD_EXPO_WEB_EXPORT', '0');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(join(root, '.env'), { force: true });
  rmdirSync(root);
});

function config() {
  return configureExpo({
    projectRoot: join(root, 'apps', 'mobile'),
    staticConfigPath: null,
    packageJsonPath: null,
    config: { extra: { directTransit: { gbisServiceKey: 'stale-config-fixture' } } },
  });
}

it('loads the root env and prefers app keys in a QA release with server-key reuse enabled', () => {
  expect(config().extra?.directTransit).toEqual({
    gbisServiceKey: env.OURROAD_NATIVE_GBIS_CLIENT_KEY,
    tagoServiceKey: env.TAGO_SERVICE_KEY,
    seoulSubwayApiKey: env.SEOUL_SUBWAY_API_KEY,
  });
});

it('keeps direct providers and native map settings out of a web export', () => {
  vi.stubEnv('OURROAD_EXPO_WEB_EXPORT', '1');
  const extra = config().extra;
  expect(extra?.kakaoMapJsKey).toBe(env.KAKAO_MAP_JS_KEY);
  expect(extra).not.toHaveProperty('directTransit');
  expect(extra).not.toHaveProperty('kakaoMapWebViewJsKey');
  expect(extra).not.toHaveProperty('kakaoMapWebViewOrigin');
});

it('requires app transit keys for a native release without the QA reuse flag', () => {
  vi.stubEnv('OURROAD_ANDROID_QA_REUSE_SERVER_TRANSIT_KEYS', '0');
  expect(config).toThrow(
    'Missing native transit settings: OURROAD_NATIVE_TAGO_CLIENT_KEY, OURROAD_NATIVE_SEOUL_SUBWAY_CLIENT_KEY',
  );
});
