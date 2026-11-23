import type { CopyTable } from '../types.ts';

export const vision = {
  'vision.title': '사진에 보이는 것(참고)',
  'vision.note':
    '휴대폰 안에서 사진을 보고 낸 참고 정보예요. 신고 유형이나 길 정보 판정에는 쓰지 않아요',
  'vision.item': '{label} {pct}퍼센트',
  'vision.none': '알아볼 수 있는 것이 없어요',
  'vision.model': '모델 {model} {version}',
  'vision.attach': '이 참고 정보를 신고에 함께 보내기',
  'vision.loading': '사진을 살펴보는 중이에요',
  'vision.unavailable': '이 휴대폰에서는 사진 참고 기능을 쓸 수 없어요. 신고는 그대로 할 수 있어요',
  'vision.admin_title': '기기 AI 참고',
  'vision.admin_note':
    '시민 휴대폰에서 사진을 보고 낸 참고 정보예요. 유형 확정과 길 정보 판정에는 쓰지 않아요',
  'vision.label.person': '사람',
  'vision.label.bicycle': '자전거',
  'vision.label.car': '자동차',
  'vision.label.motorcycle': '오토바이',
  'vision.label.bus': '버스',
  'vision.label.truck': '트럭',
  'vision.label.traffic_light': '신호등',
  'vision.label.fire_hydrant': '소화전',
  'vision.label.stop_sign': '정지 표지판',
  'vision.label.parking_meter': '주차 요금기',
  'vision.label.bench': '벤치',
  'vision.label.potted_plant': '화분',
  'vision.label.chair': '의자',
  'vision.label.suitcase': '여행 가방',
  'vision.label.umbrella': '우산',
  'vision.label.skateboard': '스케이트보드',
  'vision.label.dog': '개',
  'vision.label.cat': '고양이',
} satisfies CopyTable;
