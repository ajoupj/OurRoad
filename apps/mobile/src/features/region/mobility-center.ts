import { Linking } from 'react-native';

export const MOBILITY_CENTER = {
  name: '수원시교통약자이동지원센터',
  phone: '1666-0420',
  web: 'https://ggsts.gg.go.kr/',
  wheelchairVehicles: 94,
  allDay: true,
  referenceDate: '2026-01-19',
} as const;

export function callMobilityCenter(): void {
  void Linking.openURL(`tel:${MOBILITY_CENTER.phone.replace(/-/g, '')}`).catch(() => {});
}
