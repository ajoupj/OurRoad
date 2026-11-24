import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withProjectBuildGradle,
} from 'expo/config-plugins';

const PICK = [
  'KAKAO_MAP_JS_KEY',
  'KAKAO_MAP_ANDROID_NATIVE_KEY',
  'KAKAO_MAP_WEBVIEW_JS_KEY',
  'KAKAO_MAP_WEBVIEW_ORIGIN',
  'EXPO_PUBLIC_API_BASE_URL',
] as const;
const KAKAO_MAP_REPOSITORY = 'https://devrepo.kakao.com/nexus/repository/kakaomap-releases/';
const KAKAO_MAP_NATIVE_METADATA = 'life.ourroad.KAKAO_MAP_NATIVE_APP_KEY';
const ANDROID_QA_RELEASE = 39;

function rootEnv(projectRoot: string): Record<string, string | undefined> {
  const file = join(projectRoot, '..', '..', '.env');
  if (!existsSync(file)) return {};
  const all = parseEnv(readFileSync(file, 'utf8'));
  return Object.fromEntries(PICK.map((name) => [name, all[name]]));
}

function withKakaoAndroid(app: ExpoConfig, nativeKey: string): ExpoConfig {
  app = withProjectBuildGradle(app, (config) => {
    const { modResults } = config;
    if (!modResults.contents.includes(KAKAO_MAP_REPOSITORY)) {
      modResults.contents += `
allprojects {
  repositories {
    maven {
      url = uri('${KAKAO_MAP_REPOSITORY}')
      content { includeGroup('com.kakao.maps.open') }
    }
  }
}
`;
    }
    return config;
  });
  return withAndroidManifest(app, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    if (nativeKey) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        application,
        KAKAO_MAP_NATIVE_METADATA,
        nativeKey,
      );
    } else {
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(
        application,
        KAKAO_MAP_NATIVE_METADATA,
      );
    }
    return config;
  });
}

function removeLegacySubwayAndroid(app: ExpoConfig): ExpoConfig {
  // A prebuild without --clean can retain the old direct-access release block and overlay.
  app = withAppBuildGradle(app, (config) => {
    const { modResults } = config;
    modResults.contents = modResults.contents.replace(
      /^def ourroadSeoulSubwayDirect = [^\r\n]*\r?\n(?:[ \t]+[^\r\n]*\r?\n)*if \(ourroadSeoulSubwayDirect\) \{\r?\n(?:[ \t]+[^\r\n]*\r?\n)*\}\r?\n?/m,
      '',
    );
    return config;
  });
  return withDangerousMod(app, [
    'android',
    (config) => {
      const overlay = join(
        config.modRequest.platformProjectRoot,
        'app',
        'src',
        'seoulSubwayDirect',
      );
      rmSync(join(overlay, 'AndroidManifest.xml'), { force: true });
      rmSync(join(overlay, 'res', 'xml', 'ourroad_seoul_subway_network_security.xml'), {
        force: true,
      });
      return config;
    },
  ]);
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const env = rootEnv(projectRoot);
  const pick = (name: (typeof PICK)[number]): string => process.env[name] || env[name] || '';
  const kakaoNativeKey = pick('KAKAO_MAP_ANDROID_NATIVE_KEY')
    .trim()
    .replace(/^kakao(?=[\da-f]{32}$)/i, '');
  const qaMode = process.env.OURROAD_ANDROID_QA;
  const releaseQa = qaMode === 'release';
  const app: ExpoConfig = {
    ...config,
    name: releaseQa ? '모두의 길 테스트' : (config.name ?? '모두의 길'),
    slug: config.slug ?? 'modu-road',
    ...(releaseQa
      ? {
          version: `0.0.${ANDROID_QA_RELEASE}`,
          android: {
            ...config.android,
            package: 'life.ourroad.qa.release',
            versionCode: ANDROID_QA_RELEASE,
          },
        }
      : {}),
    ...(qaMode === '1' ? { android: { ...config.android, package: 'life.ourroad.qa' } } : {}),
    extra: {
      ...config.extra,
      kakaoMapJsKey: pick('KAKAO_MAP_JS_KEY'),
      ...(process.env.OURROAD_EXPO_WEB_EXPORT === '1'
        ? {}
        : {
            kakaoMapWebViewJsKey: pick('KAKAO_MAP_WEBVIEW_JS_KEY'),
            kakaoMapWebViewOrigin: pick('KAKAO_MAP_WEBVIEW_ORIGIN') || 'https://localhost',
          }),
      apiBaseUrl: pick('EXPO_PUBLIC_API_BASE_URL') || 'https://api.ourroad.life',
    },
  };
  const nativeApp = removeLegacySubwayAndroid(withKakaoAndroid(app, kakaoNativeKey));
  return withGradleProperties(nativeApp, (config) => {
    config.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(
      config.modResults,
      'expo.camera.document-scanner-enabled',
      'false',
    );
    return config;
  });
};
