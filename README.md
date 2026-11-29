# 모두의 길 (OurRoad)

> **2026 스페이스 해커톤 · 위성활용 비즈니스 모델 개발 부문 대상(우주항공청장상)**

모두의 길은 보행로 접근성 정보와 위성·공간데이터를 활용해 이동약자의 경로 선택을 돕는 서비스입니다. 시민은 수원·진주에서 보행 조건에 맞는 길을 찾고 대중교통 정보를 확인할 수 있습니다. 지자체는 대시보드에서 시민 신고와 보행 취약 구간을 검토하고 정비 우선순위를 확인할 수 있습니다.

[시민 웹 데모](https://ourroad.life/)

## 수상 및 팀

| 항목 | 내용                                                    |
| ---- | ------------------------------------------------------- |
| 대회 | 2026 스페이스 해커톤                                    |
| 수상 | 부문 2 위성활용 비즈니스 모델 개발 대상(우주항공청장상) |
| 결선 | 2026년 11월 25~26일, 경상국립대학교 100주년 기념관      |
| 팀   | 아주대학교 맥도날드버거킹                               |
| 팀원 | 이동현, 이동혁, 임유정, 이서연                          |

[우주항공청 결선 보도자료](https://www.korea.kr/briefing/pressReleaseView.do?newsId=156791069) · [대회 공식 수상 발표](https://www.space-hackathon.kr/bbs/board.php?bo_table=table40&wr_id=29)

## 주요 기능

- **접근성 길찾기** — 수원·진주 OpenStreetMap 보행망에서 턱 높이, 경사, 보도 폭, 계단 등 구간 속성을 반영합니다. 정보가 부족한 구간은 미확인으로 표시합니다. 경로 이탈 시 다시 탐색하고 횡단보도 구간을 음성으로 안내합니다.
- **위성·공간데이터 처리** — Python 배치에서 Landsat 8·9 지표면 온도, Sentinel-2 식생 지수, Copernicus 수치표고모형을 처리합니다. 진주 경로 탐색에는 추정 경사를 순위에 반영하고, 경로별 식생이나 그늘은 데이터가 있는 지역에서 참고 정보로 표시합니다. [위성 배치](workers-py/satellite/README.md) · [보행 데이터와 출처](apps/mobile/assets/offline/README.md)
- **대중교통 접근성** — 수원·진주 버스와 수도권 지하철의 실시간 도착 정보를 조회하고 저상버스를 필터링합니다. Android에서는 카메라 영상에서 버스 번호를 인식해 화면과 음성으로 안내합니다.
- **지자체 대시보드** — 시민이 보낸 보행 불편 신고를 검토하고, 지도에서 취약 구간과 정비 우선순위를 확인합니다.

## 저장소 구성

| 구성                                                         | 기술 및 역할                                                          |
| ------------------------------------------------------------ | --------------------------------------------------------------------- |
| [시민 앱·웹](apps/mobile/)                                   | Expo · React Native · TypeScript. 보행 경로 탐색, 대중교통, 신고      |
| [지자체 대시보드](apps/dashboard/)                           | Next.js. 지역별 취약 구간, 신고 검토, 정비 우선순위                   |
| [API](apps/api/) · [DB](packages/db/)                        | Fastify · PostgreSQL/PostGIS. 경로, 교통, 신고 API와 공간 데이터 저장 |
| [공유 경로 로직](packages/nav-core/)                         | 경로 안내와 교통 제공처 응답 처리                                     |
| [데이터 배치](workers/) · [위성 배치](workers-py/satellite/) | TypeScript · Python. 공공데이터 수집과 위성 지표 처리                 |
| [Android 비전 모듈](apps/mobile/modules/ourroad-vision/)     | CameraX · C++ · NanoDet · PaddleOCR. 기기 내 버스 번호 인식           |

## 로컬 실행

Node.js 24.11 이상(24.x), pnpm 10.34.5, Docker가 필요합니다. 저장소 루트에서 실행합니다.

```bash
corepack enable
node infra/scripts/bootstrap.mjs --env-only
pnpm install --frozen-lockfile
pnpm run infra:up
pnpm run db:migrate
pnpm run dev
```

API는 `localhost:8000`, 지자체 대시보드는 `localhost:3000`에서 실행됩니다. 시민 웹은 별도 터미널에서 아래 명령으로 실행합니다.

```bash
pnpm run web:dev --api http://127.0.0.1:8000
```

지도와 실시간 교통 기능에는 각 제공처의 인증키가 필요합니다. 환경변수, 모바일 빌드, 테스트, 데이터 적재 방법은 [개발 가이드](docs/development.md)에 정리했습니다.

## 발표자료

[결선 발표자료 다운로드 (PPTX, 79 MiB)](docs/presentation/ourroad-2026-space-hackathon.pptx?raw=true)

## 대회 포스터

<img src="docs/assets/2026-space-hackathon-poster.png" alt="2026 스페이스 해커톤 공식 홍보 포스터" width="460">

2026 스페이스 해커톤 홍보 포스터 · 우주항공청, 2026. [출처 및 공공누리 제1유형 표시](https://www.kasa.go.kr/prog/plcyBrf/brief/kor/sub01_01_04/view.do?plcyBrfNo=488) · [포스터 원본 PDF](https://www.korea.kr/common/download.do?fileId=198551567&tblKey=GMN)
