import Constants from 'expo-constants';
import { Platform } from 'react-native';

export interface MapConfig {
  jsKey: string;
  origin: string;
}

export function mapConfig(): MapConfig {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const appKey = Platform.OS === 'web' ? '' : str(extra.kakaoMapWebViewJsKey);
  return {
    jsKey: appKey || str(extra.kakaoMapJsKey),
    origin: str(extra.kakaoMapWebViewOrigin) || 'https://localhost',
  };
}
