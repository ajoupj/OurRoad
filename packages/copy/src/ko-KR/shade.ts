import type { CopyTable } from '../types.ts';

export const shade = {
  'shade.chip': {
    screen: '여름 그늘 {pct}%',
    speech: '여름 낮 그늘 약 {pct}퍼센트 추정, 건물 그림자와 위성 나무 높이 자료',
  },
  'shade.chip_none': { screen: '그늘 정보 없음', speech: '그늘 추정 정보 없음' },
  'shade.canopy': { screen: '나무 {pct}%', speech: '나무가 덮은 길 약 {pct}퍼센트, 위성 추정' },
  'shade.hot': {
    screen: '뜨거운 구간 {n}곳',
    speech: '여름에 땅이 뜨거운 구간 {n}곳, 지도에 주황 선, 위성 지표 온도 기준 추정',
  },
} as const satisfies CopyTable;
