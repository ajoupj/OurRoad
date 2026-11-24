import { isJinjuPoint } from '@modu/nav-core';
import type { LatLng } from '@modu/ui/map';

export function isJinjuTransitArea(point: LatLng | null | undefined): boolean {
  return point ? isJinjuPoint(point) : false;
}
