import type { CopyTable } from '../types.ts';

export const env = {
  'env.chip.heat': '열환경 {level}',
  'env.chip.green': '녹지 {level}',
  'env.chip.green_cover': {
    screen: '주변 녹지 {pct}%',
    speech: '길 주변 녹지 약 {pct}퍼센트',
  },
  'env.chip.green_cover.LANDCOVER_MODEL': {
    screen: '항공 영상 · 2021년',
    speech: '2021년 항공 영상에서 모델이 추정했어요',
  },
  'env.chip.green_cover.ESA_WORLDCOVER': {
    screen: 'ESA · 2021년',
    speech: '유럽우주국의 2021년 토지피복 추정 자료를 썼어요',
  },
  'env.level.LOW': '낮은 편',
  'env.level.MID': '보통',
  'env.level.HIGH': '높은 편',
  'env.chip.heat_none': '열환경 정보 없음',
  'env.chip.green_none': '녹지 정보 없음',
  'env.chip.observed': { screen: '관측 {date}', speech: '{date} 관측 기준' },
  'env.chip.stale': '오래된 관측',
  'env.chip.ranked': '순위에 반영',
  'env.chip.reference_tag': { screen: '참고용', speech: '참고로만 보여 드려요' },
} as const satisfies CopyTable;
