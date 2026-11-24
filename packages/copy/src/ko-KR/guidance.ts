import type { CopyTable } from '../types.ts';

export const guidance = {
  'map.search.placeholder': { screen: '어디로 가시나요?', speech: '어디로 가시나요, 검색' },
  'map.nearby_list': { screen: '주변 목록', speech: '주변 목록, 지도 내용을 목록으로 들어요' },
  'map.report': { screen: '신고', speech: '사진으로 불편한 곳 신고' },
  'env.legend.lst': '열환경(지표면 온도), 관측 {date}, 실시간 아님',
  'env.legend.ndvi': '녹지(NDVI), 관측 {date}, 실시간 아님',
  'env.period': '{from}부터 {to}까지',
  'env.reference_only': '참고로만 보여 드려요',

  'fac.none': '이 경로 근처에 가는 길이 확인된 시설이 없어요',
  'fac.no_interest': '관심 편의시설을 고르지 않았어요',
  'fac.access_walk': {
    screen: '경로에서 시설까지 확인된 길로 약 {m}m',
    speech: '경로에서 시설까지 확인된 길로 약 {m}미터',
  },

  'nav.uncertain': {
    screen: '위치 확인 중, 방향 안내 잠시 멈춤',
    speech: '위치를 다시 확인하고 있어요. 방향 안내를 잠시 멈출게요',
  },
  'nav.uncertain_accuracy': {
    screen: '위치 오차 약 {m}m',
    speech: '지금 위치 오차가 약 {m}미터예요. 오차가 줄면 안내를 이어 가요',
  },
  'nav.uncertain_crossing': {
    screen: '횡단 중이면 끝까지 건넌 뒤 대기',
    speech: '건너는 중이면 끝까지 건넌 뒤 안내를 기다려 주세요',
  },
  'nav.reroute_no_verified': '확인된 길로는 다시 찾을 수 없어요',
  'nav.reroute_none_any': '같은 기준으로는 다시 찾을 수 없어요',
  'nav.depart': { screen: '안내를 시작해요', speech: '경로 안내를 시작할게요' },
  'nav.straight': { screen: '{m}m 직진', speech: '{m}미터 곧장 가세요' },
  'nav.slight_left': {
    screen: '{m}m 앞에서 왼쪽 비스듬히',
    speech: '{m}미터 앞에서 왼쪽으로 비스듬히 가세요',
  },
  'nav.slight_right': {
    screen: '{m}m 앞에서 오른쪽 비스듬히',
    speech: '{m}미터 앞에서 오른쪽으로 비스듬히 가세요',
  },
  'nav.sharp_left': {
    screen: '{m}m 앞에서 왼쪽으로 크게',
    speech: '{m}미터 앞에서 왼쪽으로 크게 꺾으세요',
  },
  'nav.sharp_right': {
    screen: '{m}m 앞에서 오른쪽으로 크게',
    speech: '{m}미터 앞에서 오른쪽으로 크게 꺾으세요',
  },
  'nav.elevator': { screen: '{m}m 앞 엘리베이터', speech: '{m}미터 앞에서 엘리베이터를 타세요' },
  'nav.arrive_ahead': { screen: '{m}m 앞 목적지', speech: '{m}미터 앞에 목적지가 있어요' },
  'nav.turn_left': { screen: '{m}m 앞에서 왼쪽으로', speech: '{m}미터 앞에서 왼쪽으로' },
  'nav.clock': { screen: '{m}m 앞에서 {h}시 방향', speech: '{m}미터 앞에서 {h}시 방향으로 가세요' },
  'nav.turn_right': { screen: '{m}m 앞에서 오른쪽으로', speech: '{m}미터 앞에서 오른쪽으로' },
  'nav.off_route': {
    screen: '경로 이탈',
    speech: '경로에서 벗어났어요. 다시 찾을까요?',
  },
  'nav.arrived': '목적지에 도착했어요',
  'nav.crossing_ahead': {
    screen: '{m}m 앞 횡단보도를 건너세요',
    speech: '{m}미터 앞 횡단보도를 건너세요',
  },

  'nav.crossing_here': '횡단보도 구간이에요',

  'nav.title': '길 안내',
  'nav.map.next_point': '다음 안내 지점',
  'nav.map.destination': '도착',
  'nav.map.overview': '전체 경로 보기',
  'nav.map.follow': '내 위치 따라가기',
  'nav.map.a11y':
    '길 안내 지도. 내 위치와 확인된 경로, 다음 안내 지점이 있어요. 같은 내용은 위 안내 카드와 아래 남은 거리에 있어요',
  'nav.map.a11y_partly':
    '길 안내 지도. 내 위치와 경로, 다음 안내 지점이 있어요. 아직 확인하지 않은 구간이 섞여 있어요. 같은 내용은 위 안내 카드와 아래 남은 거리에 있어요',
  'nav.unverified_enter': '여기부터 아직 확인하지 않은 길이에요',
  'nav.violation_ahead': {
    screen: '{m}m 앞 {name}',
    speech: '{m}미터 앞 {name} 구간이에요',
  },
  'nav.violation_here': '지금 {name} 구간이에요',
  'nav.remaining': {
    screen: '목적지까지 {min}분, {dist}',
    speech: '목적지까지 약 {min}분, {dist}',
  },
  'nav.waiting_fix': {
    screen: '위치 찾는 중',
    speech: '현재 위치를 찾고 있어요',
  },
  'nav.voice': '음성 안내',
  'nav.haptic': '진동 안내',
  'nav.toggle_on': '켜짐',
  'nav.toggle_off': '꺼짐',
  'nav.toggle_hint': '이번 안내만',
  'nav.sheet': '남은 길',
  'nav.listen_all': '경로 전체 듣기',
  'nav.overview': '전체 {dist}, 기동점 {n}곳. {steps}',
  'nav.end': '종료',
  'nav.end_confirm': '안내를 끝낼까요?',
  'nav.end_yes': '끝내기',
  'nav.end_no': '계속 안내받기',
  'nav.reroute': '다시 찾기',
  'nav.continue': '계속',
  'nav.rerouting': {
    screen: '다시 찾는 중',
    speech: '확인된 길로 다시 찾고 있어요',
  },
  'nav.rerouting_any': {
    screen: '다시 찾는 중',
    speech: '같은 기준으로 다시 찾고 있어요',
  },
  'nav.rerouted': '새 경로로 안내할게요',
  'nav.reroute_no_verified_hint': '원래 경로로 돌아가거나 안내를 끝내 주세요',
  'nav.reroute_show_original': '원래 경로 보기',
  'nav.reroute_end': '안내 끝내기',
  'nav.reroute_failed': {
    screen: '다시 찾기 실패, 원래 경로로 안내',
    speech: '지금은 다시 찾을 수 없어요. 원래 경로로 계속 안내해요',
  },
  'nav.recovered': '위치를 다시 찾았어요',
  'nav.offline': {
    screen: '오프라인, 받아 둔 경로로 안내',
    speech: '인터넷이 끊겼어요. 받아 둔 경로로 계속 안내해요',
  },
  'nav.offline_local': {
    screen: '오프라인 경로',
    speech: '저장된 보행로 정보를 바탕으로 안내해요.',
  },
  'nav.background_denied': {
    screen: '화면 켜 두기',
    speech: '화면을 켜 두면 안내를 계속해요',
  },
  'nav.location_denied': '위치 권한이 없어 길 안내를 할 수 없어요',
  'nav.no_session': '안내할 경로가 없어요',
  'nav.back_to_routes': '경로 찾기로 돌아가기',
  'nav.bg.title': '모두의 길 안내 중',
  'nav.bg.body': '화면이 꺼져도 다음 안내를 알려 드려요',
  'nav.ended': '안내를 끝냈어요',
  'nav.practice.start': {
    screen: '미리 걸어 보기 시작',
    speech: '미리 걸어 보기를 시작해요. 실제 위치가 아니에요',
  },
  'nav.practice.tag': {
    screen: '연습 중, 실제 위치 아님',
    speech: '미리 걸어 보기 중이에요. 실제 위치가 아니에요',
  },
  'nav.practice.done': '미리 걸어 보기를 마쳤어요',
  'nav.practice.real': '실제로 안내 시작',
  'nav.dim.on': '화면 어둡게',
  'nav.dim.on_detail': {
    screen: '배터리 아끼기',
    speech: '배터리를 아껴요. 음성과 진동 안내는 그대로예요',
  },
  'nav.dim.off': '화면 밝게',
  'nav.arrived.report': '사진으로 신고하기',
  'nav.arrived.map': '지도로 돌아가기',
  'nav.passed': '지나갈 수 있었어요',
  'nav.passed.suffix': '알려 주면 담당자가 참고해요. 위치는 보내지 않아요',
  'nav.passed.thanks': '고마워요. 담당자가 길을 살필 때 참고해요',
  'nav.passed.limit': '오늘은 더 보낼 수 없어요. 내일 다시 알려 주세요',
  'nav.passed.failed': '보내지 못했어요. 다시 눌러 주세요',
} as const satisfies CopyTable;
