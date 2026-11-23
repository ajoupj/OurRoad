import { useCameraPermissions } from 'expo-camera';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export function useCameraPermission() {
  const [permission, requestPermission, checkPermission] = useCameraPermissions();
  const [requesting, setRequesting] = useState(false);
  const requested = useRef(false);
  const pending = useRef(false);

  const request = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setRequesting(true);
    try {
      await requestPermission();
    } catch {
      /* 권한 상태는 설정에서 다시 확인할 수 있다. */
    } finally {
      pending.current = false;
      setRequesting(false);
    }
  }, [requestPermission]);

  useEffect(() => {
    if (requested.current || !permission?.canAskAgain || permission.granted) return;
    requested.current = true;
    void request();
  }, [permission, request]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkPermission().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [checkPermission]);

  return { permission, requesting, request };
}
