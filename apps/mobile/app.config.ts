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
  withInfoPlist,
  withProjectBuildGradle,
} from 'expo/config-plugins';

const TRANSIT_KEYS = {
  gbisServiceKey: ['OURROAD_NATIVE_GBIS_CLIENT_KEY', 'GBIS_SERVICE_KEY'],
  tagoServiceKey: ['OURROAD_NATIVE_TAGO_CLIENT_KEY', 'TAGO_SERVICE_KEY'],
  seoulSubwayApiKey: ['OURROAD_NATIVE_SEOUL_SUBWAY_CLIENT_KEY', 'SEOUL_SUBWAY_API_KEY'],
} as const;
const PICK = [
  'KAKAO_MAP_JS_KEY',
  'KAKAO_MAP_ANDROID_NATIVE_KEY',
  'KAKAO_MAP_WEBVIEW_JS_KEY',
  'KAKAO_MAP_WEBVIEW_ORIGIN',
  'EXPO_PUBLIC_API_BASE_URL',
  'OURROAD_ANDROID_QA_REUSE_SERVER_TRANSIT_KEYS',
  'OURROAD_REQUIRE_NATIVE_TRANSIT',
  ...Object.values(TRANSIT_KEYS).flat(),
] as const;
const KAKAO_MAP_REPOSITORY = 'https://devrepo.kakao.com/nexus/repository/kakaomap-releases/';
const KAKAO_MAP_NATIVE_METADATA = 'life.ourroad.KAKAO_MAP_NATIVE_APP_KEY';
const ANDROID_QA_RELEASE = 64;
const SEOUL_SUBWAY_HOST = 'swopenapi.seoul.go.kr';
const TRANSIT_NETWORK_CONFIG = 'ourroad_direct_transit_network';
const TRANSIT_NETWORK_RESOURCE = `@xml/${TRANSIT_NETWORK_CONFIG}`;
const TRANSIT_NETWORK_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">${SEOUL_SUBWAY_HOST}</domain>
  </domain-config>
</network-security-config>
`;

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

function withSeoulDirectTransit(app: ExpoConfig, enabled: boolean): ExpoConfig {
  app = withAndroidManifest(app, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    const resource = application.$['android:networkSecurityConfig'];
    if (enabled) {
      if (resource && resource !== TRANSIT_NETWORK_RESOURCE) {
        throw new Error(
          'Merge the Seoul Subway host into the existing Android network security config.',
        );
      }
      application.$['android:networkSecurityConfig'] = TRANSIT_NETWORK_RESOURCE;
    } else if (resource === TRANSIT_NETWORK_RESOURCE) {
      delete application.$['android:networkSecurityConfig'];
    }
    return config;
  });
  app = withDangerousMod(app, [
    'android',
    (config) => {
      const directory = join(
        config.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml',
      );
      const file = join(directory, `${TRANSIT_NETWORK_CONFIG}.xml`);
      if (enabled) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(file, TRANSIT_NETWORK_XML);
      } else {
        rmSync(file, { force: true });
      }
      return config;
    },
  ]);
  return withInfoPlist(app, (config) => {
    const dictionary = (value: typeof config.modResults.NSAppTransportSecurity) =>
      value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const security = dictionary(config.modResults.NSAppTransportSecurity);
    const domains = { ...dictionary(security.NSExceptionDomains) };
    if (!enabled && !Object.hasOwn(domains, SEOUL_SUBWAY_HOST)) return config;
    if (enabled) domains[SEOUL_SUBWAY_HOST] = { NSExceptionAllowsInsecureHTTPLoads: true };
    else delete domains[SEOUL_SUBWAY_HOST];
    config.modResults.NSAppTransportSecurity = { ...security, NSExceptionDomains: domains };
    return config;
  });
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const env = rootEnv(projectRoot);
  const pick = (name: (typeof PICK)[number]): string => process.env[name] || env[name] || '';
  const kakaoNativeKey = pick('KAKAO_MAP_ANDROID_NATIVE_KEY')
    .trim()
    .replace(/^kakao(?=[\da-f]{32}$)/i, '');
  const qaMode = process.env.OURROAD_ANDROID_QA;
  const releaseQa = qaMode === 'release';
  const webExport =
    process.env.OURROAD_EXPO_WEB_EXPORT === '1' ||
    process.argv.some((arg) =>
      ['--web', 'web', 'all', '--platform=web', '--platform=all'].includes(arg),
    );
  const nativeBuild =
    !webExport &&
    (Boolean(qaMode) ||
      process.env.OURROAD_EXPO_NATIVE_BUILD === '1' ||
      /^(android|ios)$/.test(process.env.EAS_BUILD_PLATFORM ?? '') ||
      process.argv.some((arg) =>
        /^(?:prebuild|(?:run:|--platform=|--)?(?:android|ios))$/.test(arg),
      ));
  const reuseServerKeys =
    releaseQa &&
    !process.env.EAS_BUILD_PLATFORM &&
    pick('OURROAD_ANDROID_QA_REUSE_SERVER_TRANSIT_KEYS') === '1';
  const directTransit = nativeBuild
    ? Object.fromEntries(
        Object.entries(TRANSIT_KEYS).map(([field, [appKey, serverKey]]) => [
          field,
          pick(appKey).trim() || (reuseServerKeys ? pick(serverKey).trim() : ''),
        ]),
      )
    : undefined;
  if (directTransit && pick('OURROAD_REQUIRE_NATIVE_TRANSIT') === '1') {
    const missing = Object.entries(TRANSIT_KEYS)
      .filter(([field]) => !directTransit[field])
      .map(([, [appKey]]) => appKey);
    if (missing.length) throw new Error(`Missing native transit settings: ${missing.join(', ')}`);
  }
  const extra = { ...config.extra };
  // These values are generated per target and must never carry over from base config.
  delete extra.directTransit;
  delete extra.kakaoMapWebViewJsKey;
  delete extra.kakaoMapWebViewOrigin;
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
      ...extra,
      kakaoMapJsKey: pick('KAKAO_MAP_JS_KEY'),
      ...(webExport
        ? {}
        : {
            kakaoMapWebViewJsKey: pick('KAKAO_MAP_WEBVIEW_JS_KEY'),
            kakaoMapWebViewOrigin: pick('KAKAO_MAP_WEBVIEW_ORIGIN') || 'https://localhost',
          }),
      ...(directTransit ? { directTransit } : {}),
      apiBaseUrl: pick('EXPO_PUBLIC_API_BASE_URL') || 'https://api.ourroad.life',
    },
  };
  const nativeApp = withSeoulDirectTransit(
    removeLegacySubwayAndroid(withKakaoAndroid(app, kakaoNativeKey)),
    Boolean(directTransit?.seoulSubwayApiKey),
  );
  return withGradleProperties(nativeApp, (config) => {
    config.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(
      config.modResults,
      'expo.camera.document-scanner-enabled',
      'false',
    );
    return config;
  });
};
