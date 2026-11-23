import type { FacilityInterest } from '@modu/contracts';
import type { IconName } from '../../ui/Icon.tsx';
import type { TileTone } from '../../ui/ListRow.tsx';

export const INTEREST_ICON: Record<FacilityInterest, IconName> = {
  DISABILITY_FACILITY: 'wheelchair-accessibility',
  TOILET: 'toilet',
  COOLING_SHELTER: 'home-thermometer-outline',
  BUS_STOP: 'bus-stop',
};

export const INTEREST_TONE: Record<FacilityInterest, TileTone> = {
  DISABILITY_FACILITY: 'blue',
  TOILET: 'blue',
  COOLING_SHELTER: 'coral',
  BUS_STOP: 'neutral',
};

export const INTEREST_ICON_TONE: Record<FacilityInterest, string> = {
  DISABILITY_FACILITY: 'brand.route',
  TOILET: 'brand.route',
  COOLING_SHELTER: 'brand.coral',
  BUS_STOP: 'ink.600',
};
