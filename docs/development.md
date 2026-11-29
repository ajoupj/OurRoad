# 모두의 길 개발 가이드

이동약자 맞춤 길찾기 앱(시민 앱·웹), 지자체 대시보드, API, 자료 적재 작업 코드입니다.

> 저장소 루트의 `.env`에는 API 키와 DB 비밀번호가 들어갑니다. 팀에는 설정 이름이 담긴 `env.example`을 공유하세요.

## 구성

| 폴더                   | 내용                                           |
| ---------------------- | ---------------------------------------------- |
| `apps/api`             | API 서버(Fastify)                              |
| `apps/mobile`          | 시민 화면 한 곳에서 웹·iOS·Android를 빌드      |
| `apps/dashboard`       | 지자체 대시보드(Next.js)                       |
| `packages/*`           | 공용 코드(계약·DB·경로 규칙·화면 부품·문구·AI) |
| `workers`              | 공공자료 적재·동기화 작업                      |
| `workers-py/satellite` | 위성 지표 계산(Python)                         |
| `engines`              | Android C++ 엔진, 웹 WASM, 모델                |
| `infra`                | 로컬 DB 설정과 데이터·빌드·배포 도구           |

시민 앱을 개발할 때는 이 저장소 루트에서 `@modu/mobile` 명령을 실행합니다. 웹·iOS·Android가 쓰는 화면은 `apps/mobile/app`, 기능 코드는 `apps/mobile/src/features`, 네이티브 모듈은 `apps/mobile/modules`에서 수정합니다. 버스 검색·정류장·도착 조회는 `features/bus`에 모여 있습니다. 웹 API 구현은 `apps/api/src`, 웹과 앱이 공통으로 해석하는 응답 형식은 `packages/contracts`에 있습니다.

도구는 `infra/scripts` 아래에서 목적에 따라 찾을 수 있습니다.

| 폴더             | 도구                                                        |
| ---------------- | ----------------------------------------------------------- |
| `android`        | Android 모델 준비와 릴리즈 빌드 보조 설정                   |
| `ai`, `assets`   | 모델 팩 관리와 공용 아이콘·글꼴 생성                        |
| `data`, `db`     | 공공데이터 수집, 기기용 데이터 생성, DB 초기화·마이그레이션 |
| `demo`, `checks` | 시연 데이터 준비와 배포·객체 저장소 점검                    |
| `vercel`         | API·웹 빌드, 대시보드 배포, 환경변수 동기화                 |
| `shared`         | 스크립트에서 공유하는 저장소 경로와 모델 파일 처리          |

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
pnpm run web:dev                   # 시민 웹(:8082), 저장한 코드 변경 즉시 반영
pnpm run web:preview               # 시민 웹 릴리즈 빌드 미리보기(:8082)
```

- API, 대시보드, Expo, 웹 미리보기, Android 빌드와 워커의 로컬 설정은 루트 `.env` 한 곳에 둡니다.
- 배포: `pnpm run vercel:build-api`, `pnpm run vercel:build-web`, `pnpm run vercel:deploy-dashboard`, 점검 `pnpm run deploy:smoke`.
- 자료 적재: `pnpm -F @modu/workers <작업>`(예: `sidewalk:import`, `gbis:sync`) — `workers/package.json` 참고.

### 검증

저장소 루트에서 `pnpm test`를 실행하면 서버·공용 로직 테스트와 Expo 앱 테스트를 차례로 실행합니다. `pnpm typecheck`는 워크스페이스의 타입을 확인하고, `pnpm lint`는 코드 스타일과 패키지 의존성을 확인합니다.

웹 미리보기와 Android QA 릴리즈에서 두 흐름을 확인합니다.

1. **도보** — 장소를 검색하고 결과를 선택하면 지도가 이동합니다. 도보 유형과 경로를 선택해 안내를 시작하고, 횡단보도 구간의 지도 표시와 음성 안내를 확인합니다.
2. **대중교통** — 수원과 진주에서 정류장을 바꿔 도착 목록과 저상버스 필터를 확인합니다. 수도권 지하철 도착은 노선과 방향별로 확인합니다. 버스 번호 읽기 화면의 카메라 동작과 기기의 실제 인식 결과도 확인합니다.

릴리즈 결과에는 빌드·서명, 테스트 응답을 사용한 화면 검증, 실제 API 응답, 기기 검증 결과를 따로 기록합니다.

### 팀 개발 환경 공유

팀원에게는 `env.example`이 포함된 저장소를 공유합니다. 개발자마다 로컬 `.env`를 만들고 맡은 기능에 필요한 키를 설정합니다. 공용 서버의 키가 필요한 팀원에게는 팀 비밀 저장소에서 해당 항목의 접근 권한을 부여합니다.

시연 작업에 필요한 `SUPABASE_ACCESS_TOKEN`도 같은 파일에 둡니다. `pnpm run db:remote-setup`을 실행할 때는 원격 준비 전용 `REMOTE_DATABASE_URL`과 `REMOTE_DATABASE_SSL_CA`를 사용합니다.

| 사용할 기능             | 저장소 루트 `.env` 설정                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 카카오 지도             | `KAKAO_MAP_JS_KEY`를 설정합니다.                                                                                                                                                |
| Android 카카오 지도 SDK | `KAKAO_MAP_ANDROID_NATIVE_KEY`를 설정하고 카카오디벨로퍼스의 네이티브 앱 키에 패키지명과 APK 서명 키 해시를 등록합니다. 설정 후 Expo prebuild와 Android 빌드를 다시 실행합니다. |
| 앱 내 웹 지도           | `KAKAO_MAP_WEBVIEW_ORIGIN`에 도메인을 설정하고 해당 도메인에 등록된 JavaScript 키를 `KAKAO_MAP_WEBVIEW_JS_KEY`에 넣습니다.                                                      |
| 카카오 장소 검색        | `POI_PROVIDER=kakao`와 `KAKAO_REST_API_KEY`를 API 서버에 설정합니다.                                                                                                            |
| 실시간 대중교통         | 아래 [대중교통 제공처와 키](#대중교통-제공처와-키)에 따라 설정합니다.                                                                                                           |

### 웹 대중교통 인증키 설정

시민 웹은 운영 환경에서 `https://api.ourroad.life`를 사용합니다. 로컬 API 서버는 저장소 루트의 `.env`를 읽습니다. 웹에서 사용할 운영 키도 같은 파일에서 운영 API 프로젝트로 동기화할 수 있습니다.

`pnpm run web:dev`는 `http://localhost:8082`에서 시민 앱과 같은 Expo Router 화면을 열고, 코드 변경을 Fast Refresh로 반영합니다. `pnpm run web:preview`는 릴리즈용 웹 빌드를 만들어 같은 주소에서 제공합니다. 둘 중 하나만 실행하세요. 설치된 Android 릴리즈에 화면 변경을 반영하려면 `pnpm run android:qa:release`로 APK를 다시 만들어 설치합니다.

두 웹 명령은 `/api` 요청을 운영 API에 전달합니다. 운영 API로 화면을 확인할 때는 로컬 DB가 필요 없습니다. 로컬 API 코드로 검증할 때는 `.env`의 `DATABASE_URL`과 `DEVICE_TOKEN_PEPPER`를 설정하고 API를 실행한 뒤 `pnpm run web:dev --api http://127.0.0.1:8000` 또는 `pnpm run web:preview --api http://127.0.0.1:8000`을 사용합니다.

Vercel CLI에 로그인하고 `apps/api`를 운영 API 프로젝트에 연결한 뒤 저장소 루트에서 실행합니다. 경기버스를 동기화하려면 `.env`에 `TRANSIT_PROVIDER=gbis`를 설정합니다.

```bash
pnpm run vercel:api-env production --transit-only
```

동기화 후 API 서버를 배포하고 다음 명령으로 수원·진주 버스와 수원역 지하철 도착 정보를 확인합니다. 점검은 테스트 기기를 등록하고 조회 응답 상태만 출력합니다.

```bash
pnpm run deploy:smoke --api https://api.ourroad.life --transit
```

카카오 지도 SDK 키는 웹의 도메인과 Android의 패키지명·서명을 인증할 때 사용합니다.

진주 TAGO 정류소 조회가 실패하면 2026년 11월 9일자 국토교통부 정류장 위치정보에서 진주BIS(도시코드 38030) 1,985개를 추출한 파일로 주변 정류장을 표시합니다. 도착 시간과 차량 유형은 TAGO에서 실시간으로 조회합니다. [정류장 위치정보 원본](https://www.data.go.kr/data/15067528/fileData.do)

### 대중교통 제공처와 키

설치 앱은 카카오 지도 SDK와 기기에 포함된 수원·진주 데이터를 사용합니다. 도보 경로, 장소와 시설 검색, 사진 기록은 기기에서 처리합니다. 실시간 교통은 공식 제공처를 직접 조회합니다. 제공처에서 앱에 포함할 수 있도록 승인받은 키를 저장소 루트의 `.env`에 다음 이름으로 지정하고 네이티브 앱을 다시 빌드합니다.

| 기능                       | 제공처              | 웹 API 서버 환경변수                        | iOS·Android 빌드 환경변수                |
| -------------------------- | ------------------- | ------------------------------------------- | ---------------------------------------- |
| 경기버스 정류장·노선·도착  | GBIS                | `TRANSIT_PROVIDER=gbis`, `GBIS_SERVICE_KEY` | `OURROAD_NATIVE_GBIS_CLIENT_KEY`         |
| 진주 버스 정류장·노선·도착 | TAGO                | `TAGO_SERVICE_KEY`                          | `OURROAD_NATIVE_TAGO_CLIENT_KEY`         |
| 진주 실시간 차량 위치      | 진주시 버스정보     | `TAGO_SERVICE_KEY`                          | `OURROAD_NATIVE_TAGO_CLIENT_KEY`         |
| 수도권 지하철 도착         | 서울 열린데이터광장 | `SEOUL_SUBWAY_API_KEY`                      | `OURROAD_NATIVE_SEOUL_SUBWAY_CLIENT_KEY` |

웹과 설치 앱은 각각 `apps/api/src/transit/routes.ts`와 `apps/mobile/src/api/direct-transit.ts`를 거쳐 제공처를 호출합니다. 제공처 응답 처리는 `packages/nav-core/src/transit`, 화면에 전달하는 형식은 `packages/contracts`에서 관리합니다. 지하철 도착은 웹에도 같은 제공처 처리를 적용합니다.

앱에 포함하는 키는 설치 파일에서 확인할 수 있습니다. 웹 운영용 키는 서버 환경변수로 관리합니다. 서울 지하철 키를 설정하면 운영체제가 해당 제공처 호스트에 HTTP 요청을 허용합니다. 키를 바꾼 뒤 기존 네이티브 프로젝트를 사용한다면 대상 플랫폼으로 Expo prebuild를 다시 실행한 다음 빌드합니다. 기본 개발 명령과 EAS의 대상 플랫폼으로 네이티브 빌드를 구분합니다. 플랫폼 인자가 없는 빌드에서는 `OURROAD_EXPO_NATIVE_BUILD=1`을 지정합니다.

별도 네이티브 빌드나 CI에서도 키 누락을 오류로 처리하려면 `.env` 또는 CI 빌드 환경에 `OURROAD_REQUIRE_NATIVE_TRANSIT=1`을 설정합니다. Windows QA 릴리즈는 `pnpm run android:qa:release --check`로 키 유무를 점검할 수 있습니다. 로컬 테스트 APK에 포함해도 되는 서버용 교통 키를 매번 재사용하려면 루트 `.env`에 `OURROAD_ANDROID_QA_REUSE_SERVER_TRANSIT_KEYS=1`을 한 번 설정합니다. 한 번의 빌드에만 적용하려면 `--reuse-server-transit-keys`를 붙입니다. 앱용 키가 설정되어 있으면 해당 값을 먼저 사용합니다.

설치 앱의 대중교통 길찾기는 주변 정류장에서 환승 없이 갈 수 있는 버스와 앱에 포함된 지하철 구간의 예상 경로를 제공합니다. 버스 환승을 포함한 경로 비교, 서버의 환경 지도 타일, 공동 신고는 웹에서 제공합니다.

## Mac에서 iOS 앱 테스트하기

Xcode와 iOS 시뮬레이터, Node 24, pnpm 10을 설치합니다. 지도까지 확인하려면 저장소 루트의 로컬 `.env`에 `KAKAO_MAP_WEBVIEW_ORIGIN`과 해당 도메인에 등록한 `KAKAO_MAP_WEBVIEW_JS_KEY`를 설정합니다. 실시간 도착 정보는 위의 네이티브 앱 키로 연결합니다.

저장소 루트에서 실행합니다. 처음 빌드할 때 Expo가 `apps/mobile/ios` 프로젝트를 생성합니다.

```bash
pnpm install --frozen-lockfile
pnpm -F @modu/mobile ios
```

개인 iPhone에서 테스트할 때는 iPhone을 Mac에 연결하고 개발자 모드를 켭니다. Xcode의 **Signing & Capabilities**에서 Apple 계정의 **Personal Team**을 선택한 뒤 `pnpm -F @modu/mobile ios --device`로 실행합니다. [Expo 로컬 빌드](https://docs.expo.dev/guides/local-app-development/) · [Apple Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account/)

## 지하철 실시간 도착 정보

서울 열린데이터광장에서 지하철 실시간 도착정보 API 인증키를 발급받습니다. 웹은 API 서버의 `SEOUL_SUBWAY_API_KEY`, 설치 앱은 앱용 `OURROAD_NATIVE_SEOUL_SUBWAY_CLIENT_KEY`를 사용합니다. 수도권 지원 역의 상행·하행 또는 내선·외선 도착 정보를 표시합니다. [서울 열린데이터광장 API](https://data.seoul.go.kr/dataList/OA-12764/F/1/datasetView.do)

## Android에서 네이티브 AI 확인하기

Android 테스트 앱의 **대중교통 → 버스 번호 읽기**에서 카메라를 켜고 버스 번호판을 비춥니다. CameraX 미리보기 프레임을 C++ 엔진이 처리해 NanoDet로 번호 영역을 찾고 PaddleOCR로 숫자를 읽습니다. 새로 인식한 번호는 화면과 음성으로 안내합니다. 지도 연동에 사용할 토지피복 모델과 호출 인터페이스도 포함합니다. 웹과 iOS의 버스 번호 읽기 화면은 카메라 미리보기를 제공합니다. [Expo 모듈](../apps/mobile/modules/ourroad-vision) · [C++ 소스 정보](../engines/ourroad-native/source.json)

Node.js, Android SDK·NDK, CMake 4.1.2와 Expo 앱의 의존성을 설치합니다. 모델을 포함한 릴리즈 APK를 만들 때에는 학습 모델을 내보낸 로컬 OurRoadAI 저장소의 경로를 지정합니다. 아래 예시에서는 OurRoad가 OurRoadAI 폴더 바로 아래에 있습니다. 설치용 APK는 별도의 테스트 릴리즈 키로 서명합니다. [Android APK 서명](https://developer.android.com/tools/apksigner)

처음 빌드할 때는 아래 비전 모델 준비 명령과 [Whisper Tiny Q4_1 모델 준비](../apps/mobile/assets/speech/README.md)를 각각 실행합니다. 같은 모델 팩을 쓰는 후속 빌드에서는 준비 단계를 생략할 수 있습니다. 모델 팩과 네이티브 설정을 그대로 쓰면 CMake가 기존 컴파일 결과를 재사용합니다.

Android QA에 들어가는 모델의 버전, 해시, 입출력은 [모델 목록](../engines/models/android-qa.json)에 기록합니다. `node infra/scripts/android/qa-model-packs.mjs`로 로컬 모델 팩을 점검할 수 있으며, Android QA 릴리즈 빌드도 이 검사를 실행합니다.

```powershell
$ourRoadAiRoot = (Resolve-Path ..).Path
node infra/scripts/android/android-vision-qa.mjs stage $ourRoadAiRoot
pnpm run android:qa:release
```

OpenCV 소스나 CMake 임시 폴더 위치를 지정할 때는 루트 `.env`에 `OURROAD_OPENCV_SOURCE`와 `OURROAD_ANDROID_CXX_ROOT`를 한 번 적습니다.

릴리즈 APK에는 JS 번들, 암호화된 비전 모델 3개, 한국어 음성 검색용 `whisper.model`이 들어갑니다. CPU 추론에는 앱에 할당된 코어를 쓰고, 가속 빌드는 Android 10 이상에서 호환되는 비전 모델 연산을 NNAPI 또는 WebGPU로 실행할 수 있습니다. 가속 경로를 사용할 수 없으면 OpenCV CPU로 실행합니다.

저장소 상위 폴더의 `.secrets/android-vision-qa-release`에 팀의 `qa-release.p12`와 `qa-release.password`가 있으면 같은 명령에서 서명과 검증을 마칩니다. 별도 위치를 쓰는 경우 `.env`에 `OURROAD_ANDROID_QA_SIGNING_DIR`를 한 번 지정합니다. 기존 빌드에 서명만 적용하려면 `pnpm run android:qa:release --sign-existing`를 실행합니다. 저장소 루트에서 ARM64 휴대폰에 서명된 APK를 설치할 수 있습니다.

```powershell
adb install -r apps/mobile/android/app/build/outputs/apk/release/ourroad-qa-release.apk
```

휴대폰에서 **모두의 길 테스트**를 엽니다. 빌드마다 만든 테스트 모델 팩의 키는 네이티브 라이브러리에서 조합해 메모리에서만 사용합니다. 이 방식은 APK를 풀어 키 파일을 바로 읽는 일을 막고, 실행 중 키나 모델을 분석할 수 있는 환경에서는 추출이 가능합니다. 모델을 다시 준비한 경우 APK를 다시 빌드합니다. [Android 앱의 하드코딩된 키](https://developer.android.com/privacy-and-security/risks/hardcoded-cryptographic-secrets)

## 수원·진주 도보 길찾기

웹과 앱은 출발 지역에 맞는 수원 또는 진주 보행망으로 도보 경로와 이탈 후 새 경로를 계산합니다. Android 설치본에는 두 지역의 보행망과 장소 목록이 들어 있습니다. 지도 배경은 카카오 지도에서 불러옵니다.

보행망과 저장한 시설은 OpenStreetMap 자료를 사용합니다. 현장 확인이 필요한 구간과 시설을 구분해 안내합니다. 검증된 구간을 요구하는 단계에서는 조건을 충족하는 경로가 없을 수 있습니다. 실시간 버스 도착 정보와 신고 전송에는 인터넷 연결이 필요합니다. [데이터 출처와 생성 방법](../apps/mobile/assets/offline/README.md)

진주시 버스정보 API 활용을 승인받으면 노선 상세에서 경유 정류장과 실시간 차량 위치를 조회할 수 있습니다. 인증키는 저장소 루트의 로컬 `.env`와 운영 API 서버의 `TAGO_SERVICE_KEY`에 설정합니다. 같은 공공데이터포털 계정에서 승인받은 TAGO 버스도착·노선정보에도 같은 키를 사용합니다. [TAGO 버스노선정보](https://www.data.go.kr/data/15098529/openapi.do) · [진주시 버스정보](https://www.data.go.kr/data/15157536/openapi.do)

정류장 파일을 새로 받을 때는 `pnpm run data:fetch -- bus-stops --city-code 38030`으로 진주BIS 전체를 추출합니다. 사고다발지역 조사 자료는 승인된 키로 `pnpm run data:fetch -- accident-zone --city jinju`를 실행합니다.
