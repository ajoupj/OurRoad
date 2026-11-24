import type { LatLng } from '@modu/ui/map';
import { Linking } from 'react-native';
import { isJinjuTransitArea } from './transit-area.ts';

const SUWON_CENTER = {
  region: 'suwon',
  name: '수원시교통약자이동지원센터',
  phone: '1666-0420',
  wheelchairVehicles: 94,
  referenceDate: '2026-01-19',
} as const;

const JINJU_CENTER = {
  region: 'jinju',
  name: '경상남도광역이동지원센터',
  phone: '1566-4488',
  wheelchairVehicles: 38,
  referenceDate: '2026-07-13',
} as const;

export const mobilityCenterAt = (point?: LatLng | null) =>
  isJinjuTransitArea(point) ? JINJU_CENTER : SUWON_CENTER;

export function callMobilityCenter(phone: string): void {
  void Linking.openURL(`tel:${phone.replace(/-/g, '')}`).catch(() => {});
}
