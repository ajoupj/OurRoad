import Constants from 'expo-constants';

export interface MapConfig {
  jsKey: string;
  origin: string;
}

export function mapConfig(): MapConfig {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    jsKey: str(extra.kakaoMapJsKey),
    origin: str(extra.kakaoMapWebViewOrigin) || 'https://localhost',
  };
}
