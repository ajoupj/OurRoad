import { createHmac } from 'node:crypto';
import {
  createTagoTransitSource as createPortableTagoTransitSource,
  normalizeServiceKey,
} from '@modu/nav-core/transit';

export {
  isJinjuBusArea,
  isTagoRouteId,
  isTagoStationId,
  ROUTE_VEHICLES_UNAVAILABLE,
  type TagoTransitSource,
} from '@modu/nav-core/transit';

export function createTagoTransitSource(
  options: Omit<Parameters<typeof createPortableTagoTransitSource>[0], 'vehicleId'>,
) {
  const key = normalizeServiceKey(options.serviceKey);
  return createPortableTagoTransitSource({
    ...options,
    vehicleId: (routeNo, plate) =>
      createHmac('sha256', key)
        .update(routeNo)
        .update('\0')
        .update(plate)
        .digest('hex')
        .slice(0, 24),
  });
}
