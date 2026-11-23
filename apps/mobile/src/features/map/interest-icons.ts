import type { FacilityInterest } from '@modu/contracts';
import type { IconName } from '../../ui/Icon.tsx';

export const INTEREST_ICON: Record<FacilityInterest, IconName> = {
  DISABILITY_FACILITY: 'wheelchair-accessibility',
  TOILET: 'toilet',
  COOLING_SHELTER: 'home-thermometer-outline',
  BUS_STOP: 'bus-stop',
};

export const INTEREST_ICON_TONE: Record<FacilityInterest, string> = {
  DISABILITY_FACILITY: 'brand.route',
  TOILET: 'brand.teal',
  COOLING_SHELTER: 'brand.coral',
  BUS_STOP: 'ink.600',
};
