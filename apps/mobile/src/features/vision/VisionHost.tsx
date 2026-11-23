import { AiModelsResponse } from '@modu/contracts';
import { bridgeHtml } from '@modu/vision-engine';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useRef, useState, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import {
  WebView as RNWebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import { api, type ApiClient } from '../../api/client.ts';
import {
  createBridgeSession,
  planFrom,
  type BridgePlan,
  type BridgeSession,
} from './bridge-session.ts';
import { setVisionRunner } from './runner.ts';

export const VISION_EDGE = 640;

interface WebViewHandle {
  injectJavaScript(script: string): void;
}
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

async function photoToBase64(uri: string): Promise<string> {
  const out = await manipulateAsync(uri, [{ resize: { width: VISION_EDGE } }], {
    compress: 0.8,
    format: SaveFormat.JPEG,
    base64: true,
  });
  if (!out.base64) throw new Error('no base64');
  return out.base64;
}

export function VisionHost({ client = api }: { client?: ApiClient }) {
  const web = useRef<WebViewHandle>(null);
  const session = useRef<BridgeSession | null>(null);
  const [plan, setPlan] = useState<BridgePlan | null>(null);

  useEffect(() => {
    let alive = true;
    const s = createBridgeSession({
      inject: (js) => web.current?.injectJavaScript(js),
      toBase64: photoToBase64,
    });
    session.current = s;
    setVisionRunner(s.runner);
    client
      .get('/v1/ai/models', AiModelsResponse)
      .then((res) => planFrom(res))
      .catch(() => null)
      .then((p) => {
        if (!alive) return;
        s.start(p);
        setPlan(p);
      });
    return () => {
      alive = false;
      setVisionRunner(null);
      s.dispose();
      session.current = null;
    };
  }, [client]);

  if (!plan) return null;
  return (
    <View
      testID="vision-host"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, left: 0, top: 0 }}
    >
      <WebView
        ref={web}
        testID="vision-webview"
        source={{ html: bridgeHtml(), baseUrl: `${plan.origin}/ai/` }}
        originWhitelist={[plan.origin]}
        onMessage={(e: WebViewMessageEvent) => session.current?.onMessage(e.nativeEvent.data)}
        javaScriptEnabled
        allowFileAccess={false}
        setSupportMultipleWindows={false}
        mixedContentMode="never"
      />
    </View>
  );
}
