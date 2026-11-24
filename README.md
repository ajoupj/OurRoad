# 모두의 길 — 코드

이동약자 맞춤 길찾기 앱(시민 앱·웹), 지자체 대시보드, API, 자료 적재 작업 코드입니다.

> `.env`·`.env.demo`에는 API 키·DB 비밀번호 같은 **비밀 값**이 들어 있습니다. 팀 밖으로 보내거나 공개 저장소에 올리지 마세요.

## 구성

| 폴더                   | 내용                                           |
| ---------------------- | ---------------------------------------------- |
| `apps/api`             | API 서버(Fastify)                              |
| `apps/mobile`          | 시민 앱(Expo — iOS·Android·웹)                 |
| `apps/dashboard`       | 지자체 대시보드(Next.js)                       |
| `packages/*`           | 공용 코드(계약·DB·경로 규칙·화면 부품·문구·AI) |
| `workers`              | 공공자료 적재·동기화 작업                      |
| `workers-py/satellite` | 위성 지표 계산(Python)                         |
| `engines`              | 기기 AI 엔진(WASM)·모델                        |
| `infra`                | 로컬 DB(docker compose)·배포 스크립트          |

## 준비

- Node 24, pnpm 10(`corepack enable`)
- Docker(로컬 DB)
- 위성 작업만: Python 3.13 + uv

저장소 루트에서 다음 명령을 실행합니다. 첫 줄은 `env.example`을 바탕으로 `.env`를 만들고 로컬 DB 비밀번호와 앱 인증에 필요한 값을 생성합니다. 기존 `.env`가 있으면 그대로 사용합니다.

```bash
node infra/scripts/bootstrap.mjs --env-only
pnpm install
pnpm run infra:up        # 로컬 PostGIS·객체 저장소
pnpm run db:migrate      # DB 스키마
pnpm run dev             # API(:8000) + 대시보드(:3000)
pnpm -F @modu/mobile start          # 시민 앱(Expo 개발 빌드)
pnpm -F @modu/mobile web:build      # 시민 웹 빌드
```

- `.env` = 로컬 개발용, `.env.demo` = 시연 DB 연결(필요할 때만).
- 배포: `pnpm run vercel:build-api`, `pnpm run vercel:build-web`, `pnpm run vercel:deploy-dashboard`, 점검 `pnpm run deploy:smoke`.
- 자료 적재: `pnpm -F @modu/workers <작업>`(예: `sidewalk:import`, `gbis:sync`) — `workers/package.json` 참고.

### 팀 개발 환경 공유

팀원에게는 `env.example`이 포함된 저장소를 공유합니다. 개발자마다 로컬 `.env`를 만들고 맡은 기능에 필요한 키를 설정합니다. 공용 서버의 키가 필요한 팀원에게는 팀 비밀 저장소에서 해당 항목의 접근 권한을 부여합니다.

| 사용할 기능               | 저장소 루트 `.env` 설정                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expo 웹에서 로컬 API 연결 | `EXPO_PUBLIC_API_BASE_URL=http://localhost:8000`과 실제 웹 주소에 맞는 `CITIZEN_WEB_ORIGINS`를 설정합니다. 웹이 8082 포트면 `CITIZEN_WEB_ORIGINS=http://localhost:8082`를 사용합니다. |
| 카카오 지도               | `KAKAO_MAP_JS_KEY`를 설정합니다.                                                                                                                                                      |
| Android 카카오 지도 SDK   | `KAKAO_MAP_ANDROID_NATIVE_KEY`를 설정하고 카카오디벨로퍼스의 네이티브 앱 키에 패키지명과 APK 서명 키 해시를 등록합니다. 설정 후 Expo prebuild와 Android 빌드를 다시 실행합니다.       |
| 앱 내 웹 지도             | `KAKAO_MAP_WEBVIEW_ORIGIN`에 도메인을 설정하고 해당 도메인에 등록된 JavaScript 키를 `KAKAO_MAP_WEBVIEW_JS_KEY`에 넣습니다.                                                            |
| 카카오 장소 검색          | `POI_PROVIDER=kakao`와 `KAKAO_REST_API_KEY`를 API 서버에 설정합니다.                                                                                                                  |
| 경기버스 실시간 도착      | `TRANSIT_PROVIDER=gbis`와 `GBIS_SERVICE_KEY`를 API 서버에 설정합니다.                                                                                                                 |
| 진주 버스 정류장·도착     | TAGO 버스도착정보 활용 승인 후 `TAGO_SERVICE_KEY`를 API 서버에 설정합니다. 같은 키로 버스정류소정보를 쓸 수 있으면 최신 정류소를 조회합니다.                                          |
| 지하철 실시간 도착        | `SEOUL_SUBWAY_API_KEY`를 API 서버에 설정합니다.                                                                                                                                       |

### 대중교통 인증키 설정

웹과 iOS·Android 앱은 운영 환경에서 `https://api.ourroad.life`를 공통으로 사용합니다. 대중교통 인증키는 API 서버에 한 번만 설정합니다. 로컬 API 서버는 저장소 루트의 `.env`를 읽습니다. 운영 앱에 적용할 키도 같은 파일에서 운영 API 프로젝트로 동기화할 수 있습니다.

Vercel CLI에 로그인하고 `apps/api`를 운영 API 프로젝트에 연결한 뒤 저장소 루트에서 실행합니다. 경기버스를 동기화하려면 `.env`에 `TRANSIT_PROVIDER=gbis`를 설정합니다.

```bash
pnpm run vercel:api-env -- .env production --transit-only
```

동기화 후에는 API 서버를 다시 배포합니다. 새 Android 빌드로 전환한 뒤부터는 대중교통 인증키를 바꿀 때 앱을 다시 빌드할 필요가 없습니다. 카카오 지도 SDK 키는 웹의 도메인과 Android의 패키지명·서명을 인증할 때 사용합니다.

진주 TAGO 정류소 조회가 실패하면 2026년 11월 9일자 국토교통부 정류장 위치정보에서 진주BIS(도시코드 38030) 1,985개를 추출한 파일로 주변 정류장을 표시합니다. 도착 시간과 차량 유형은 TAGO에서 실시간으로 조회합니다. [정류장 위치정보 원본](https://www.data.go.kr/data/15067528/fileData.do)

## Mac에서 iOS 앱 테스트하기

Xcode와 iOS 시뮬레이터, Node 24, pnpm 10을 설치합니다. 지도까지 확인하려면 저장소 루트의 로컬 `.env`에 `KAKAO_MAP_WEBVIEW_ORIGIN`과 해당 도메인에 등록한 `KAKAO_MAP_WEBVIEW_JS_KEY`를 설정합니다. 도착 정보와 장소 검색은 기존 API 서버를 사용합니다.

저장소 루트에서 실행합니다. 처음 빌드할 때 Expo가 `apps/mobile/ios` 프로젝트를 생성합니다.

```bash
pnpm install --frozen-lockfile
pnpm -F @modu/mobile ios
```

개인 iPhone에서 테스트할 때는 iPhone을 Mac에 연결하고 개발자 모드를 켭니다. Xcode의 **Signing & Capabilities**에서 Apple 계정의 **Personal Team**을 선택한 뒤 `pnpm -F @modu/mobile ios --device`로 실행합니다. [Expo 로컬 빌드](https://docs.expo.dev/guides/local-app-development/) · [Apple Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account/)

## 지하철 실시간 도착 정보

서울 열린데이터광장에서 지하철 실시간 도착정보 API 인증키를 발급받고 API 서버 환경 변수 `SEOUL_SUBWAY_API_KEY`에 등록합니다. 로컬 개발에서는 저장소 루트의 `.env`에 넣고 API 서버를 다시 시작합니다. 앱 빌드나 Git에는 키를 넣지 않습니다. 수도권 지원 역의 상행·하행 또는 내선·외선 도착 정보를 표시합니다. 공식 샘플 키로 조회할 수 있는 역은 서울역입니다. [서울 열린데이터광장 API](https://data.seoul.go.kr/dataList/OA-12764/F/1/datasetView.do)

## Android에서 네이티브 AI 확인하기

Android 테스트 앱의 **대중교통 → 버스 번호 읽기**에서 카메라를 켜고 버스 번호판을 비춥니다. CameraX 미리보기 프레임을 C++ 엔진이 처리해 NanoDet로 번호 영역을 찾고 PaddleOCR로 숫자를 읽습니다. 새로 인식한 번호는 화면과 음성으로 안내합니다. 지도 연동에 사용할 토지피복 모델과 호출 인터페이스도 포함합니다. 신고용 힌트는 `VisionHost`에서 생성합니다. [Expo 모듈](apps/mobile/modules/ourroad-vision) · [C++ 소스 정보](engines/ourroad-native/source.json) · [신고 사진 연결부](apps/mobile/src/features/vision/VisionHost.tsx)

Node.js, Android SDK·NDK, CMake 4.1.2와 Expo 앱의 의존성을 설치합니다. 모델을 포함한 릴리즈 APK를 만들 때에는 학습 모델을 내보낸 로컬 OurRoadAI 저장소의 경로를 지정합니다. 아래 예시에서는 OurRoad가 OurRoadAI 폴더 바로 아래에 있습니다. 설치용 APK는 별도의 테스트 릴리즈 키로 서명합니다. [Android APK 서명](https://developer.android.com/tools/apksigner)

처음 빌드할 때는 아래 비전 모델 준비 명령과 [Whisper Tiny Q4_1 모델 준비](apps/mobile/assets/speech/README.md)를 각각 실행합니다. 같은 모델 팩을 쓰는 후속 빌드에서는 준비 단계를 생략할 수 있습니다. 모델 팩과 네이티브 설정을 그대로 쓰면 CMake가 기존 컴파일 결과를 재사용합니다.

```powershell
$ourRoadAiRoot = (Resolve-Path ..).Path
node infra/scripts/android-vision-qa.mjs stage $ourRoadAiRoot
$openCvSource = Join-Path $ourRoadAiRoot 'OurRoadEngine/third_party/opencv'
if (Test-Path -LiteralPath $openCvSource) { $env:OURROAD_OPENCV_SOURCE = $openCvSource }
$env:OURROAD_ANDROID_CXX_ROOT = Join-Path $ourRoadAiRoot 'out/av-gradle'
Set-Location apps/mobile
$env:OURROAD_ANDROID_QA = 'release'
pnpm exec expo prebuild --platform android --no-install
Set-Location android
.\gradlew.bat -I ../../../infra/scripts/android-vision-qa-windows.init.gradle :app:assembleRelease '-PreactNativeArchitectures=arm64-v8a' '-PourroadHardwareAcceleration=true' '-Pexpo.useLegacyPackaging=true' --max-workers=4
```

릴리즈 APK에는 JS 번들, 암호화된 비전 모델 3개, 한국어 음성 검색용 `whisper.model`이 들어갑니다. CPU 추론에는 앱에 할당된 코어를 쓰고, 가속 빌드는 Android 10 이상에서 호환되는 비전 모델 연산을 NNAPI 또는 WebGPU로 실행할 수 있습니다. 가속 경로를 사용할 수 없으면 OpenCV CPU로 실행합니다. ARM64 휴대폰에 직접 설치하거나, 서명한 APK를 `ourroad-release.apk`로 저장한 폴더에서 다음 명령을 실행합니다.

```powershell
adb install -r .\ourroad-release.apk
```

휴대폰에서 **모두의 길 테스트**를 엽니다. 빌드마다 만든 테스트 모델 팩의 키는 네이티브 라이브러리에서 조합해 메모리에서만 사용합니다. 이 방식은 APK를 풀어 키 파일을 바로 읽는 일을 막고, 실행 중 키나 모델을 분석할 수 있는 환경에서는 추출이 가능합니다. 모델을 다시 준비한 경우 APK를 다시 빌드합니다. [Android 앱의 하드코딩된 키](https://developer.android.com/privacy-and-security/risks/hardcoded-cryptographic-secrets)

## 수원·진주 도보 길찾기

웹과 앱은 출발 지역에 맞는 수원 또는 진주 보행망으로 도보 경로와 이탈 후 새 경로를 계산합니다. Android 설치본에는 두 지역의 보행망과 장소 목록이 들어 있습니다. 지도 배경은 카카오 지도에서 불러옵니다.

보행망과 저장한 시설은 OpenStreetMap 자료를 사용합니다. 현장 확인이 필요한 구간과 시설을 구분해 안내합니다. 검증된 구간을 요구하는 단계에서는 조건을 충족하는 경로가 없을 수 있습니다. 실시간 버스 도착 정보와 신고 전송에는 인터넷 연결이 필요합니다. [데이터 출처와 생성 방법](apps/mobile/assets/offline/README.md)

진주시 버스정보 API 활용을 승인받으면 노선 상세에서 경유 정류장과 실시간 차량 위치를 조회할 수 있습니다. 인증키는 저장소 루트의 로컬 `.env`와 운영 API 서버의 `TAGO_SERVICE_KEY`에 설정합니다. 같은 공공데이터포털 계정에서 승인받은 TAGO 버스도착·노선정보에도 같은 키를 사용합니다. [TAGO 버스노선정보](https://www.data.go.kr/data/15098529/openapi.do) · [진주시 버스정보](https://www.data.go.kr/data/15157536/openapi.do)

정류장 파일을 새로 받을 때는 `pnpm run data:fetch -- bus-stops --city-code 38030`으로 진주BIS 전체를 추출합니다. 사고다발지역 조사 자료는 승인된 키로 `pnpm run data:fetch -- accident-zone --city jinju`를 실행합니다.
