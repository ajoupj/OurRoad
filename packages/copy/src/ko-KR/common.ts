import type { CopyTable } from '../types.ts';

export const common = {
  'app.name': '모두의 길',
  'app.tagline': '모두가 편하게 이동할 수 있는 길',
  'dashboard.title': '모두의 길 보행환경 관리',

  'badge.demo': '가상 예시',
  'route.badge.recommended': '추천',
  'route.status.met': '편안한 경로, 필수 조건 충족',
  'route.status.not_evaluated': '필수 조건 없이 확인된 길로 찾았어요',
  'route.status.partly': '일부 확인 안 된 길 포함',
  'status.passable': '이동 가능',
  'status.blocked': '이동 불가',

  'a11y.busy': '처리 중',

  'common.ok': '확인',
  'web.share_copied': '글을 복사했어요. 문자나 메신저에 붙여 넣어 보내세요',
  'web.share_failed': '자동으로 복사하지 못했어요. 아래 글을 선택해 복사해 주세요.',
  'web.settings_hint': '브라우저 주소창 옆 사이트 설정에서 위치와 카메라 권한을 허용해 주세요',
} as const satisfies CopyTable;
