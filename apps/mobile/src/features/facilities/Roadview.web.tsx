import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { loadKakaoSdk, type MapWindow } from '@modu/ui/map';
import { AppText } from '@modu/ui/native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { View } from 'react-native';
import { mapConfig } from '../map/config.ts';

export const ROADVIEW_RADIUS_M = 50;

interface RoadviewSdk {
  maps: {
    LatLng: new (lat: number, lng: number) => unknown;
    Roadview: new (container: unknown) => { setPanoId(panoId: number, position: unknown): void };
    RoadviewClient: new () => {
      getNearestPanoId(
        position: unknown,
        radius: number,
        cb: (panoId: number | null) => void,
      ): void;
    };
  };
}

export function RoadviewPhoto(props: { lat: number; lng: number; testID?: string }) {
  const box = useRef<ComponentRef<typeof View>>(null);
  const [key] = useState(() => mapConfig().jsKey);
  const [found, setFound] = useState<boolean | null>(key ? null : false);
  const { lat, lng } = props;
  useEffect(() => {
    const el = box.current as unknown;
    if (!key || !el) return undefined;
    let alive = true;
    loadKakaoSdk(globalThis as unknown as MapWindow, key).then(
      (kakao) => {
        if (!alive) return;
        const sdk = kakao as unknown as RoadviewSdk;
        if (!sdk.maps.Roadview || !sdk.maps.RoadviewClient) {
          setFound(false);
          return;
        }
        const pos = new sdk.maps.LatLng(lat, lng);
        new sdk.maps.RoadviewClient().getNearestPanoId(pos, ROADVIEW_RADIUS_M, (panoId) => {
          if (!alive) return;
          if (panoId === null) {
            setFound(false);
            return;
          }
          new sdk.maps.Roadview(el).setPanoId(panoId, pos);
          setFound(true);
        });
      },
      () => {
        if (alive) setFound(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [key, lat, lng]);
  if (found === false) return null;
  return (
    <View testID={props.testID} style={{ gap: space['1'] }}>
      <View
        ref={box}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          height: 200,
          borderRadius: radius.card,
          overflow: 'hidden',
          backgroundColor: colorAt('surface.sunken'),
        }}
      />
      {found ? (
        <AppText variant="caption" tone="ink.600">
          {t('fac.roadview.caption')}
        </AppText>
      ) : null}
    </View>
  );
}
