import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { ROOT, loadDotEnv } from '../shared/workspace.mjs';
import { verifyStagedAndroidModels } from './qa-model-packs.mjs';

const mobile = join(ROOT, 'apps', 'mobile');
const android = join(mobile, 'android');
const apk = join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const signedApk = join(dirname(apk), 'ourroad-qa-release.apk');
const packageName = 'life.ourroad.qa.release';
const providers = ['gbisServiceKey', 'tagoServiceKey', 'seoulSubwayApiKey'];
const usage =
  'Usage: node infra/scripts/android/build-android-qa.mjs [--check | --sign-existing] [--reuse-server-transit-keys]';

function run(command, args, { cwd, env, label, capture = true }) {
  // Expo's public config contains the APK's credentials. Keep child output private.
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    windowsHide: true,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'ignore',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed (${result.status ?? result.error?.code ?? 'interrupted'}).`);
  }
  return result.stdout;
}

function windowsTools(env) {
  if (process.platform !== 'win32') throw new Error('Use --check outside Windows.');

  const localSdk = env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Android', 'Sdk');
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || localSdk;
  if (!sdk || !existsSync(join(sdk, 'build-tools'))) {
    throw new Error('Set ANDROID_HOME to an Android SDK with Android SDK Build-Tools installed.');
  }
  const aapt = readdirSync(join(sdk, 'build-tools'))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((version) => join(sdk, 'build-tools', version, 'aapt.exe'))
    .find(existsSync);
  if (!aapt) throw new Error('Install Android SDK Build-Tools with aapt.exe.');
  env.ANDROID_HOME = sdk;
  env.ANDROID_SDK_ROOT = sdk;

  const studioJava = env.ProgramFiles && join(env.ProgramFiles, 'Android', 'Android Studio', 'jbr');
  if (!env.JAVA_HOME && studioJava && existsSync(join(studioJava, 'bin', 'java.exe'))) {
    env.JAVA_HOME = studioJava;
  }
  const pathName = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'Path';
  env[pathName] = [
    dirname(process.execPath),
    env.JAVA_HOME && join(env.JAVA_HOME, 'bin'),
    env[pathName],
  ]
    .filter(Boolean)
    .join(delimiter);

  const workspace = dirname(ROOT);
  env.OURROAD_ANDROID_CXX_ROOT = resolve(
    ROOT,
    env.OURROAD_ANDROID_CXX_ROOT || join(workspace, 'out', 'av-gradle'),
  );
  const localOpenCv = join(workspace, 'OurRoadEngine', 'third_party', 'opencv');
  if (!env.OURROAD_OPENCV_SOURCE && existsSync(localOpenCv)) {
    env.OURROAD_OPENCV_SOURCE = localOpenCv;
  }
  return aapt;
}

function readConfig(output, source) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`${source} did not contain a valid Expo config.`);
  }
}

function verifyQaConfig(config, source) {
  if (
    config?.android?.package !== packageName ||
    !Number.isInteger(config.android.versionCode) ||
    config.android.versionCode < 1 ||
    typeof config.version !== 'string' ||
    !config.version
  ) {
    throw new Error(`${source} did not contain the Android QA package and version.`);
  }
  const transit = config.extra?.directTransit;
  const missing = providers.filter(
    (provider) => typeof transit?.[provider] !== 'string' || !transit[provider].trim(),
  );
  if (missing.length)
    throw new Error(`${source} is missing transit keys for ${missing.join(', ')}.`);
}

function verifyApk(expected, aapt, env) {
  const asset = run('tar.exe', ['-xOf', apk, 'assets/app.config'], {
    cwd: android,
    env,
    label: 'Reading APK Expo config',
  });
  const packaged = readConfig(asset, 'The APK');
  verifyQaConfig(packaged, 'The APK');
  if (
    packaged.android.versionCode !== expected.android.versionCode ||
    packaged.version !== expected.version ||
    providers.some(
      (name) => packaged.extra.directTransit[name] !== expected.extra.directTransit[name],
    )
  ) {
    throw new Error('The APK version or transit configuration differs from the prebuild check.');
  }

  const manifest = run(aapt, ['dump', 'badging', apk], {
    cwd: android,
    env,
    label: 'Reading APK Android manifest',
  });
  const version = manifest.match(
    /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m,
  );
  if (
    version?.[1] !== packageName ||
    version[2] !== String(expected.android.versionCode) ||
    version[3] !== expected.version
  ) {
    throw new Error('The Android manifest version differs from the prebuild check.');
  }
}

function signApk(aapt, env) {
  const signingDir = resolve(
    ROOT,
    env.OURROAD_ANDROID_QA_SIGNING_DIR ||
      join(dirname(ROOT), '.secrets', 'android-vision-qa-release'),
  );
  if (!existsSync(signingDir)) {
    console.log(`Android QA signing directory is absent. Raw release APK available at ${apk}`);
    return;
  }
  const keystore = join(signingDir, 'qa-release.p12');
  const passwordFile = join(signingDir, 'qa-release.password');
  if (!existsSync(keystore) || !existsSync(passwordFile)) {
    throw new Error('Android QA signing requires qa-release.p12 and qa-release.password.');
  }
  const password = readFileSync(passwordFile, 'utf8').trim();
  if (!password) throw new Error('Android QA signing password file is empty.');
  const signer = join(dirname(aapt), 'lib', 'apksigner.jar');
  const java = env.JAVA_HOME ? join(env.JAVA_HOME, 'bin', 'java.exe') : 'java.exe';
  const temporary = join(dirname(apk), `.ourroad-qa-${randomUUID()}.apk`);
  const passwordEnv = 'OURROAD_QA_SIGNING_PASSWORD';

  try {
    run(
      java,
      [
        '-jar',
        signer,
        'sign',
        '--ks',
        keystore,
        '--ks-type',
        'PKCS12',
        '--ks-key-alias',
        'ourroad-qa-release',
        '--ks-pass',
        `env:${passwordEnv}`,
        '--key-pass',
        `env:${passwordEnv}`,
        '--v4-signing-enabled',
        'false',
        '--out',
        temporary,
        apk,
      ],
      {
        cwd: android,
        env: { ...env, [passwordEnv]: password },
        label: 'Signing the Android QA release',
      },
    );
    run(java, ['-jar', signer, 'verify', temporary], {
      cwd: android,
      env,
      label: 'Verifying the Android QA release signature',
    });
    renameSync(temporary, signedApk);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log(`Verified signed Android QA APK at ${signedApk}`);
}

function main() {
  const flags = new Set(process.argv.slice(2));
  if (flags.has('--help')) {
    console.log(usage);
    return;
  }
  const checkOnly = flags.has('--check');
  const signExisting = flags.has('--sign-existing');
  const validFlags = ['--check', '--sign-existing', '--reuse-server-transit-keys'];
  if ((checkOnly && signExisting) || [...flags].some((flag) => !validFlags.includes(flag))) {
    throw new Error(usage);
  }
  if (!checkOnly && !signExisting) {
    verifyStagedAndroidModels();
    console.log('Android QA model packs match engines/models/android-qa.json.');
  }

  const env = {
    ...process.env,
    CI: '1',
    EXPO_NO_DOTENV: '1',
    OURROAD_ANDROID_QA: 'release',
    OURROAD_EXPO_NATIVE_BUILD: '1',
    OURROAD_EXPO_WEB_EXPORT: '0',
    OURROAD_REQUIRE_NATIVE_TRANSIT: '1',
    ...(flags.has('--reuse-server-transit-keys')
      ? { OURROAD_ANDROID_QA_REUSE_SERVER_TRANSIT_KEYS: '1' }
      : {}),
  };
  const file = loadDotEnv();
  for (const name of [
    'OURROAD_ANDROID_CXX_ROOT',
    'OURROAD_OPENCV_SOURCE',
    'OURROAD_ANDROID_QA_SIGNING_DIR',
  ]) {
    if (!env[name] && file?.[name]) env[name] = file[name];
  }
  const aapt = checkOnly ? undefined : windowsTools(env);
  const expo = join(mobile, 'scripts', 'expo.mjs');
  const expected = readConfig(
    run(process.execPath, [expo, 'config', '--type', 'public', '--json'], {
      cwd: mobile,
      env,
      label: 'Resolving the Android QA config (check OURROAD_NATIVE_* or use the approved QA flag)',
    }),
    'Expo',
  );
  verifyQaConfig(expected, 'Expo');
  console.log(`Android QA config verified for ${packageName} ${expected.version}.`);
  console.log('GBIS, TAGO, and Seoul subway keys are present.');
  if (!aapt) return;

  if (!signExisting) buildRelease(expo, env);

  verifyApk(expected, aapt, env);
  console.log(`Verified the Android manifest and transit config in ${apk}`);
  signApk(aapt, env);
}

function buildRelease(expo, env) {
  console.log('Generating Android project with Expo prebuild.');
  run(process.execPath, [expo, 'prebuild', '--platform', 'android', '--no-install'], {
    cwd: mobile,
    env,
    label: 'Expo Android prebuild',
  });

  console.log('Building the ARM64 Android QA release.');
  const gradleCommand =
    [
      '& .\\gradlew.bat',
      "-I '../../../infra/scripts/android/android-vision-qa-windows.init.gradle'",
      ':app:assembleRelease',
      "'-PreactNativeArchitectures=arm64-v8a'",
      "'-PourroadHardwareAcceleration=true'",
      "'-Pexpo.useLegacyPackaging=true'",
      '--max-workers=1 --no-parallel --console=plain',
    ].join(' ') + '; exit $LASTEXITCODE';
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', gradleCommand], {
    cwd: android,
    env,
    label: 'Gradle assembleRelease',
    // Windows build daemons can retain output pipe handles after the Gradle client exits.
    capture: false,
  });
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
