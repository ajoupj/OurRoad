import type { CopyTable } from '../types.ts';

export const home = {
  'sheet.expand': '더 보기',
  'sheet.collapse': '접기',
  'sheet.lower': '내리기',

  'home.search': { screen: '어디로 가시나요?', speech: '어디로 가시나요, 도착지 검색' },
  'home.route': { screen: '길찾기', speech: '길찾기, 출발과 도착을 정해 경로 보기' },
  'home.chips': '관심 편의시설 바로 보기',
  'home.chip.go': '{name}, 주변 목록으로 보기',
  'home.locate': { screen: '내 위치', speech: '내 위치, 지도를 지금 위치로 옮기기' },
  'home.locate.done': '지도를 지금 위치로 옮겼어요',
  'home.report': { screen: '신고', speech: '신고, 이 근처 불편한 곳을 사진으로 알리기' },
  'home.sheet.title': '내 주변',
  'home.places': '자주 가는 곳',
  'home.kinds': '종류별로 찾기',

  'search.back': '뒤로',
  'search.clear_input': '입력 지우기',
  'search.shortcuts': '바로가기',

  'trip.mode.walk': '도보',
  'trip.mode.transit': '대중교통',
  'route.card.rank': '{n}번째 경로',
  'route.preview': '미리보기',
  'route.barriers': '계단 {stairs}곳, 급경사 {slope}곳, 턱 {kerb}곳',

  'settings.group.guide': '안내 방법',
  'settings.group.route': '길찾기',
  'settings.group.records': '내 기록',
  'settings.group.info': '정보',
} as const satisfies CopyTable;
