import { t } from '@modu/copy';
import { EMPTY_SCENE, type LatLng, type MapMarker, type MapScene } from '@modu/ui/map';
import type { Favorite } from '../search/stores.ts';
import { distanceM } from './geo.ts';

const SAME_PLACE_M = 15;

export function favoriteMapLabel(f: Favorite): string {
  return f.label === 'CUSTOM' ? f.name : t(`fav.label.${f.label}`);
}

export function favoriteMarkers(items: readonly Favorite[]): MapMarker[] {
  return items.map((f) => ({
    id: `fav-${f.id}`,
    kind: 'FAVORITE' as const,
    position: { lat: f.lat, lng: f.lng },
    label: favoriteMapLabel(f),
  }));
}

export function withFavorites(scene: MapScene, items: readonly Favorite[]): MapScene {
  if (items.length === 0) return scene;
  const taken = scene.markers.map((m) => m.position);
  const stars = favoriteMarkers(items).filter(
    (m) => !taken.some((p) => distanceM(p, m.position) < SAME_PLACE_M),
  );
  return { ...scene, markers: [...stars, ...scene.markers] };
}

export function homeScene(items: readonly Favorite[], me?: LatLng): MapScene {
  const base: MapScene = me
    ? { ...EMPTY_SCENE, markers: [{ id: 'me', kind: 'ME', position: me, label: t('map.me') }] }
    : EMPTY_SCENE;
  return withFavorites(base, items);
}
