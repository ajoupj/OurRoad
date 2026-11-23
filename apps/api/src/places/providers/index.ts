import type { PlaceProvider } from '../provider.ts';
import { createKakaoLocalProvider } from './kakao.ts';
import { createMockProvider } from './mock.ts';
import { createTmapProvider } from './tmap.ts';

export const POI_PROVIDERS = ['mock', 'kakao', 'tmap'] as const;
export type PoiProviderName = (typeof POI_PROVIDERS)[number];

export function createPlaceProvider(
  name: PoiProviderName = 'mock',
  keys: { TMAP_APP_KEY?: string; KAKAO_REST_API_KEY?: string } = {},
): PlaceProvider {
  switch (name) {
    case 'mock':
      return createMockProvider();
    case 'kakao':
      if (!keys.KAKAO_REST_API_KEY) throw new Error('POI_PROVIDER=kakao needs KAKAO_REST_API_KEY');
      return createKakaoLocalProvider({ restKey: keys.KAKAO_REST_API_KEY });
    case 'tmap':
      if (!keys.TMAP_APP_KEY) throw new Error('POI_PROVIDER=tmap needs TMAP_APP_KEY');
      return createTmapProvider({ appKey: keys.TMAP_APP_KEY });
  }
}
