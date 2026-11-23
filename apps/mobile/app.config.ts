import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { AndroidConfig, withGradleProperties } from 'expo/config-plugins';

const PICK = ['KAKAO_MAP_JS_KEY', 'KAKAO_MAP_WEBVIEW_ORIGIN', 'EXPO_PUBLIC_API_BASE_URL'] as const;

function rootEnv(projectRoot: string): Record<string, string | undefined> {
  const file = join(projectRoot, '..', '..', '.env');
  if (!existsSync(file)) return {};
  const all = parseEnv(readFileSync(file, 'utf8'));
  return Object.fromEntries(PICK.map((name) => [name, all[name]]));
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const env = rootEnv(projectRoot);
  const pick = (name: (typeof PICK)[number]): string => process.env[name] || env[name] || '';
  const qaMode = process.env.OURROAD_ANDROID_QA;
  const releaseQa = qaMode === 'release';
  const app: ExpoConfig = {
    ...config,
    name: releaseQa ? '모두의 길 테스트' : (config.name ?? '모두의 길'),
    slug: config.slug ?? 'modu-road',
    ...(releaseQa
      ? {
          android: { ...config.android, package: 'life.ourroad.qa.release', versionCode: 16 },
        }
      : {}),
    ...(qaMode === '1' ? { android: { ...config.android, package: 'life.ourroad.qa' } } : {}),
    extra: {
      ...config.extra,
      kakaoMapJsKey: pick('KAKAO_MAP_JS_KEY'),
      kakaoMapWebViewOrigin: pick('KAKAO_MAP_WEBVIEW_ORIGIN') || 'https://localhost',
      apiBaseUrl: pick('EXPO_PUBLIC_API_BASE_URL') || 'https://api.ourroad.life',
    },
  };
  return withGradleProperties(app, (config) => {
    config.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(
      config.modResults,
      'expo.camera.document-scanner-enabled',
      'false',
    );
    return config;
  });
};
