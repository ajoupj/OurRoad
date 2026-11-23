import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { buildRoadviewHtml } from '@modu/ui/map';
import { AppText } from '@modu/ui/native';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { View } from 'react-native';
import {
  WebView as RNWebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import { mapConfig, type MapConfig } from '../map/config.ts';

export const ROADVIEW_RADIUS_M = 50;
export const ROADVIEW_GUARD_MS = 10_000;

const WebView = RNWebView as unknown as ComponentType<WebViewProps>;

export function parseRoadviewMessage(data: string): boolean | null {
  try {
    const m = JSON.parse(data) as Record<string, unknown>;
    return m && m.type === 'roadview' && typeof m.found === 'boolean' ? m.found : null;
  } catch {
    return null;
  }
}

export function RoadviewPhoto(props: {
  lat: number;
  lng: number;
  testID?: string;
  config?: MapConfig;
}) {
  const cfg = useMemo(() => props.config ?? mapConfig(), [props.config]);
  const [found, setFound] = useState<boolean | null>(cfg.jsKey ? null : false);
  const { lat, lng } = props;
  const html = useMemo(
    () =>
      cfg.jsKey
        ? buildRoadviewHtml({ appKey: cfg.jsKey, lat, lng, radiusM: ROADVIEW_RADIUS_M })
        : null,
    [cfg.jsKey, lat, lng],
  );

  useEffect(() => {
    if (found !== null) return undefined;
    const guard = setTimeout(() => setFound(false), ROADVIEW_GUARD_MS);
    return () => clearTimeout(guard);
  }, [found]);

  if (found === false || !html) return null;
  return (
    <View testID={props.testID} style={{ gap: space['1'] }}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          height: 200,
          borderRadius: radius.card,
          overflow: 'hidden',
          backgroundColor: colorAt('surface.sunken'),
        }}
      >
        <WebView
          testID={props.testID ? `${props.testID}-webview` : undefined}
          source={{ html, baseUrl: cfg.origin }}
          originWhitelist={['https://*', 'about:*']}
          onMessage={(e: WebViewMessageEvent) => {
            const v = parseRoadviewMessage(e.nativeEvent.data);
            if (v !== null) setFound(v);
          }}
          onError={() => setFound(false)}
          onHttpError={() => setFound(false)}
          onShouldStartLoadWithRequest={(r) =>
            r.url === 'about:blank' || r.url.startsWith(cfg.origin)
          }
          setSupportMultipleWindows={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={{ flex: 1, backgroundColor: 'transparent' }}
        />
      </View>
      {found ? (
        <AppText variant="caption" tone="ink.600">
          {t('fac.roadview.caption')}
        </AppText>
      ) : null}
    </View>
  );
}
