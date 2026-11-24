import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const ANDROID_QA_RELEASE = 34;
const SEOUL_SUBWAY_METADATA = 'life.ourroad.SEOUL_SUBWAY_API_KEY';
const SEOUL_SUBWAY_OVERLAY = 'seoulSubwayDirect';
const SEOUL_SUBWAY_NETWORK = 'ourroad_seoul_subway_network_security';

function rootEnv(
  projectRoot: string,
  names: readonly string[] = PICK,
): Record<string, string | undefined> {
  const file = join(projectRoot, '..', '..', '.env');
  if (!existsSync(file)) return {};
  const all = parseEnv(readFileSync(file, 'utf8'));
  return Object.fromEntries(names.map((name) => [name, all[name]]));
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

function withSeoulSubwayAndroid(app: ExpoConfig, enabled: boolean): ExpoConfig {
  app = withAppBuildGradle(app, (config) => {
    const { modResults } = config;
    if (!modResults.contents.includes('ourroadSeoulSubwayDirect')) {
      modResults.contents += `
def ourroadSeoulSubwayDirect = System.getenv('OURROAD_ANDROID_QA') == 'release' &&
    System.getenv('OURROAD_ANDROID_SUBWAY_DIRECT') == '1'
if (ourroadSeoulSubwayDirect) {
    def overlay = file('src/${SEOUL_SUBWAY_OVERLAY}')
    def overlayManifest = new File(overlay, 'AndroidManifest.xml')
    if (!overlayManifest.isFile() || !new File(overlay, 'res/xml/${SEOUL_SUBWAY_NETWORK}.xml').isFile()) {
        throw new GradleException('Generate the Seoul subway Android QA overlay with Expo prebuild first.')
    }
    android.sourceSets.release {
        manifest.srcFile(overlayManifest)
        res.srcDir(new File(overlay, 'res'))
    }
}
`;
    }
    return config;
  });
  return withDangerousMod(app, [
    'android',
    (config) => {
      const overlay = join(
        config.modRequest.platformProjectRoot,
        'app',
        'src',
        SEOUL_SUBWAY_OVERLAY,
      );
      const manifest = join(overlay, 'AndroidManifest.xml');
      const xmlDir = join(overlay, 'res', 'xml');
      const security = join(xmlDir, `${SEOUL_SUBWAY_NETWORK}.xml`);
      if (!enabled) {
        rmSync(manifest, { force: true });
        rmSync(security, { force: true });
        return config;
      }
      const { projectRoot } = config.modRequest;
      const key = (
        process.env.SEOUL_SUBWAY_API_KEY ||
        rootEnv(projectRoot, ['SEOUL_SUBWAY_API_KEY']).SEOUL_SUBWAY_API_KEY ||
        ''
      ).trim();
      if (!key)
        throw new Error('SEOUL_SUBWAY_API_KEY is required for the direct subway Android QA build.');
      const value = key
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');

      mkdirSync(xmlDir, { recursive: true });
      writeFileSync(
        security,
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">swopenapi.seoul.go.kr</domain>
  </domain-config>
</network-security-config>
`,
      );
      writeFileSync(
        manifest,
        `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/${SEOUL_SUBWAY_NETWORK}">
    <meta-data android:name="${SEOUL_SUBWAY_METADATA}" android:value="${value}" />
  </application>
</manifest>
`,
      );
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
  const directSubwayQa = releaseQa && process.env.OURROAD_ANDROID_SUBWAY_DIRECT === '1';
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
      kakaoMapWebViewJsKey: pick('KAKAO_MAP_WEBVIEW_JS_KEY'),
      kakaoMapWebViewOrigin: pick('KAKAO_MAP_WEBVIEW_ORIGIN') || 'https://localhost',
      apiBaseUrl: pick('EXPO_PUBLIC_API_BASE_URL') || 'https://api.ourroad.life',
    },
  };
  const nativeApp = withSeoulSubwayAndroid(withKakaoAndroid(app, kakaoNativeKey), directSubwayQa);
  return withGradleProperties(nativeApp, (config) => {
    config.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(
      config.modResults,
      'expo.camera.document-scanner-enabled',
      'false',
    );
    return config;
  });
};
