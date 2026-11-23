import type { CopyTable } from '../types.ts';

export const disclaimer = {
  'disclaimer.verified_only': '현장에서 확인된 길만 안내해요',
  'disclaimer.location_error': '위치와 도착예측에는 오차가 있을 수 있습니다',
  'disclaimer.env_reference': '위성 관측일 기준 참고정보예요. 실시간이 아니고 체감온도도 아니에요',
  'disclaimer.no_realtime_obstacle':
    '갑자기 생긴 장애물은 알 수 없어요. 현장 상황도 함께 살펴 주세요',
  'disclaimer.no_door_position': '버스 정차 위치와 출입문 위치는 안내하지 않아요',
} as const satisfies CopyTable;
