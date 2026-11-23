import type { RouteStopsResponse, TransitPlan } from '@modu/contracts';
import { t } from '@modu/copy';
import { colorAt, radius } from '@modu/ui';
import type { LatLng } from '@modu/ui/map';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { MapView } from '../map/MapView.tsx';
import { MAP_FILL } from '../../ui/Guidance.tsx';
import { fetchRouteStops } from './api.ts';
import { planScene } from './scene.ts';

const PREVIEW_HEIGHT = 200;
const PADDING = { top: 36, right: 28, bottom: 28, left: 28 };

const cache = new Map<string, Promise<RouteStopsResponse>>();
function stopsOf(routeId: string): Promise<RouteStopsResponse> {
  let p = cache.get(routeId);
  if (!p) {
    p = fetchRouteStops(routeId);
    cache.set(routeId, p);
    p.catch(() => cache.delete(routeId));
  }
  return p;
}

export const resetPlanPreviewCache = () => cache.clear();

export function PlanPreview(props: {
  plan: TransitPlan;
  start: LatLng | null;
  dest: LatLng | null;
  testID?: string;
}) {
  const { plan, start, dest } = props;
  const [stops, setStops] = useState<Record<string, RouteStopsResponse>>({});

  useEffect(() => {
    let alive = true;
    const ids = [plan.route_id, ...(plan.transfer ? [plan.transfer.route_id] : [])];
    for (const id of ids) {
      stopsOf(id).then(
        (s) => {
          if (alive) setStops((m) => (m[id] ? m : { ...m, [id]: s }));
        },
        () => undefined,
      );
    }
    return () => {
      alive = false;
    };
  }, [plan]);

  const startLat = start?.lat ?? null;
  const startLng = start?.lng ?? null;
  const destLat = dest?.lat ?? null;
  const destLng = dest?.lng ?? null;
  const first = stops[plan.route_id] ?? null;
  const second = plan.transfer ? (stops[plan.transfer.route_id] ?? null) : null;
  const built = useMemo(
    () =>
      planScene({
        plan,
        stops: first,
        transferStops: second,
        start: startLat !== null && startLng !== null ? { lat: startLat, lng: startLng } : null,
        dest: destLat !== null && destLng !== null ? { lat: destLat, lng: destLng } : null,
      }),
    [plan, first, second, startLat, startLng, destLat, destLng],
  );
  const fit = useMemo(() => ({ points: built.fit, padding: PADDING }), [built]);

  return (
    <View
      testID={props.testID}
      style={{
        height: PREVIEW_HEIGHT,
        borderRadius: radius.card,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colorAt('line.card'),
        backgroundColor: colorAt('surface.sunken'),
      }}
    >
      <MapView scene={built.scene} fit={fit} summary={t('bus.map.a11y.preview')} style={MAP_FILL} />
    </View>
  );
}
