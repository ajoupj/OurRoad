import { colorAt } from './tokens.ts';

export function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`hex color expected: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (l1 + 0.05) / (l2 + 0.05);
}

export interface ContrastPair {
  fg: string;
  bg: string;
  min: 4.5 | 3;
  use: string;
}

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { fg: 'ink.900', bg: 'surface.bg', min: 4.5, use: '본문 / 화면 배경' },
  { fg: 'ink.900', bg: 'surface.card', min: 4.5, use: '본문 / 흰 카드' },
  { fg: 'ink.900', bg: 'surface.chip', min: 4.5, use: '가상 예시 배지 글자' },
  { fg: 'ink.600', bg: 'surface.bg', min: 4.5, use: '보조 글자 / 화면 배경' },
  { fg: 'ink.600', bg: 'surface.selected', min: 4.5, use: '보조 글자 / 선택 영역' },
  { fg: 'ink.600', bg: 'surface.sunken', min: 4.5, use: '비활성 버튼 글자' },
  { fg: 'ink.500', bg: 'surface.bg', min: 3, use: '아이콘·꺼진 스위치 트랙' },
  { fg: 'ink.inverse', bg: 'ink.500', min: 3, use: '꺼진 스위치 손잡이 / 트랙' },
  { fg: 'ink.inverse', bg: 'brand.route', min: 4.5, use: '주 버튼 흰 글자·켜진 스위치 손잡이' },
  { fg: 'brand.route', bg: 'surface.bg', min: 4.5, use: '경로색 글자 / 화면 배경' },
  { fg: 'brand.route', bg: 'surface.selected', min: 4.5, use: '경로색 글자 / 선택 영역' },
  { fg: 'brand.route', bg: 'surface.card', min: 3, use: '보조 버튼 테두리·켜진 스위치 트랙' },
  {
    fg: 'route.verified',
    bg: 'route.unverified-band',
    min: 3,
    use: '확인 전 구간 점 / 옅은 띠(지도·범례)',
  },
  { fg: 'brand.route-ink', bg: 'surface.selected', min: 4.5, use: '배지·링크·보조 버튼 글자' },
  { fg: 'status.info-ink', bg: 'status.info-bg', min: 4.5, use: '안내 상자' },
  { fg: 'ink.900', bg: 'brand.sky', min: 4.5, use: '잉크 글자 / 메인 하늘(시작 화면)' },
  { fg: 'ink.900', bg: 'brand.mint', min: 4.5, use: '잉크 글자 / 민트(신고 버튼·완료 원)' },
  { fg: 'status.danger', bg: 'surface.card', min: 4.5, use: '경고 글자 / 흰 바탕' },
  { fg: 'status.danger', bg: 'status.danger-bg', min: 4.5, use: '이동 불가 배지' },
  { fg: 'route.verified', bg: 'surface.map-base', min: 3, use: '경로선 / 지도 바탕' },
  { fg: 'route.verified', bg: 'surface.map-park', min: 3, use: '경로선 / 공원 면' },
  { fg: 'route.alt', bg: 'surface.map-base', min: 3, use: '대안선 / 지도 바탕(흰 테두리 병행)' },
  { fg: 'env.ndvi-dot', bg: 'surface.map-park', min: 3, use: '녹지 점 / 공원 면' },
  { fg: 'camera.caption', bg: 'camera.chrome', min: 4.5, use: '카메라 화면 글자' },
  { fg: 'focus.ring', bg: 'surface.bg', min: 3, use: '포커스 링(대시보드)' },
  {
    fg: 'line.control',
    bg: 'surface.card',
    min: 3,
    use: '입력·보조 버튼 테두리, 꺼진 스위치 트랙',
  },
  { fg: 'line.control', bg: 'surface.bg', min: 3, use: '보조 버튼 테두리 / 화면 배경' },
  { fg: 'ink.inverse', bg: 'line.control', min: 3, use: '꺼진 스위치 손잡이 / 트랙' },
  { fg: 'ink.900', bg: 'surface.sunken', min: 4.5, use: '눌린 보조 버튼 글자' },
  { fg: 'ink.900', bg: 'surface.selected', min: 4.5, use: '선택 영역 글자' },
  { fg: 'brand.teal', bg: 'surface.card', min: 4.5, use: '선택 표시 글자·아이콘 / 흰 바탕' },
  { fg: 'brand.teal', bg: 'brand.teal-bg', min: 4.5, use: '충족·확인 배지, 선택한 칩 글자' },
  { fg: 'ink.900', bg: 'brand.teal-bg', min: 4.5, use: '선택한 칩·라디오 글자' },
  { fg: 'ink.inverse', bg: 'brand.teal', min: 4.5, use: '켜진 스위치 손잡이·체크 표시' },
  { fg: 'brand.teal', bg: 'surface.bg', min: 3, use: '켜진 스위치 트랙·선택 테두리 / 화면 배경' },
  {
    fg: 'brand.coral',
    bg: 'surface.card',
    min: 3,
    use: '신고·즐겨찾기 아이콘 / 흰 바탕(그래픽만)',
  },
  { fg: 'ink.900', bg: 'brand.coral-bg', min: 4.5, use: '알림 상자 글자' },
  { fg: 'brand.route', bg: 'surface.card', min: 4.5, use: '링크·파란 아이콘 / 흰 바탕' },
  { fg: 'ink.inverse', bg: 'ink.900', min: 4.5, use: '히어로 시작 면 흰 글자' },
  { fg: 'ink.inverse', bg: 'brand.coral-deep', min: 4.5, use: '히어로 산호 짙은 면 흰 글자' },
  { fg: 'ink.inverse', bg: 'brand.navy', min: 4.5, use: '히어로 남색 면 흰 글자' },
  { fg: 'brand.violet', bg: 'brand.violet-bg', min: 3, use: '안전한 길 아이콘 / 보라 바탕' },
  { fg: 'brand.green', bg: 'brand.green-bg', min: 3, use: '쾌적한 길 아이콘 / 초록 바탕' },
  { fg: 'brand.green', bg: 'surface.card', min: 3, use: '녹지·그늘 심볼 / 흰 바탕' },
  { fg: 'brand.green', bg: 'surface.sunken', min: 3, use: '녹지·그늘 심볼 / 회색 바탕' },
  { fg: 'brand.amber', bg: 'surface.card', min: 3, use: '쉼터 심볼 / 흰 바탕' },
  { fg: 'brand.amber', bg: 'surface.sunken', min: 3, use: '쉼터 심볼 / 회색 바탕' },
  { fg: 'brand.amber', bg: 'brand.amber-bg', min: 3, use: '쉼터 심볼 / 주황 바탕' },
  { fg: 'brand.coral-deep', bg: 'brand.coral-bg', min: 3, use: '휴식이 있는 길 아이콘' },
  { fg: 'brand.coral-deep', bg: 'surface.sunken', min: 3, use: '열환경 심볼 / 회색 바탕' },
  { fg: 'brand.navy', bg: 'surface.sunken', min: 3, use: '기본 경로 아이콘 / 회색 바탕' },
];

export const FORBIDDEN_PAIRS: readonly ContrastPair[] = [
  {
    fg: 'ink.inverse',
    bg: 'brand.sky',
    min: 4.5,
    use: '흰 글자 / 메인 하늘 — 금지(잉크 글자 사용)',
  },
  { fg: 'brand.mint', bg: 'surface.card', min: 3, use: '민트 / 흰 바탕 — 면 전용(글자·선 금지)' },
  {
    fg: 'brand.coral',
    bg: 'surface.card',
    min: 4.5,
    use: '산호 / 흰 바탕 — 글자 금지(아이콘·점 같은 그래픽만)',
  },
  { fg: 'line.grabber', bg: 'surface.card', min: 3, use: '시트 손잡이 — 장식 전용' },
];

export interface ContrastResult extends ContrastPair {
  ratio: number;
  pass: boolean;
}

export function checkContrast(pairs: readonly ContrastPair[] = CONTRAST_PAIRS): ContrastResult[] {
  return pairs.map((p) => {
    const ratio = Math.round(contrastRatio(colorAt(p.fg), colorAt(p.bg)) * 100) / 100;
    return { ...p, ratio, pass: ratio >= p.min };
  });
}
