import { bridgeHtml } from '@modu/vision-engine';
import { useEffect, useRef, useState, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import {
  WebView as RNWebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import { api, type ApiClient } from '../../api/client.ts';
import {
  createRoleSession,
  fallbackInit,
  prepareRoles,
  type PreparedRoles,
  type RoleSession,
} from './role-session.ts';

interface WebViewHandle {
  injectJavaScript(script: string): void;
}
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

export type RoleParams = PreparedRoles['params'];

export function RoleVisionHost(props: {
  roles: readonly string[];
  onSession: (session: RoleSession | null, params: RoleParams) => void;
  client?: ApiClient;
}) {
  const { roles, onSession, client = api } = props;
  const web = useRef<WebViewHandle>(null);
  const session = useRef<RoleSession | null>(null);
  const [origin, setOrigin] = useState<string | null>(null);
  const rolesKey = roles.join(',');

  useEffect(() => {
    let alive = true;
    const s = createRoleSession({ inject: (js) => web.current?.injectJavaScript(js) });
    session.current = s;
    void (async () => {
      const prepared = await prepareRoles(client, rolesKey.split(','));
      if (!alive) return;
      if (!prepared) {
        onSession(null, {});
        return;
      }
      setOrigin(prepared.origin);
      s.start(prepared.init);
      if (await s.ready()) {
        if (alive) onSession(s, prepared.params);
        return;
      }
      const fb = await fallbackInit(client, prepared);
      if (!alive) return;
      if (!fb) {
        onSession(null, {});
        return;
      }
      s.start(fb.init);
      const ok = await s.ready();
      if (alive) onSession(ok ? s : null, ok ? fb.params : {});
    })();
    return () => {
      alive = false;
      s.dispose();
      session.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, rolesKey]);

  if (!origin) return null;
  return (
    <View
      testID="role-vision-host"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, left: 0, top: 0 }}
    >
      <WebView
        ref={web}
        testID="role-vision-webview"
        source={{ html: bridgeHtml(), baseUrl: `${origin}/ai/` }}
        originWhitelist={[origin]}
        onMessage={(e: WebViewMessageEvent) => session.current?.onMessage(e.nativeEvent.data)}
        javaScriptEnabled
        allowFileAccess={false}
        setSupportMultipleWindows={false}
        mixedContentMode="never"
      />
    </View>
  );
}
