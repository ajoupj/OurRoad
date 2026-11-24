import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

export function useScreenReaderEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let useInitialValue = true;
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (value) => {
      useInitialValue = false;
      setEnabled(value);
    });
    void isScreenReaderEnabled().then((value) => {
      if (useInitialValue) setEnabled(value);
    });
    return () => {
      useInitialValue = false;
      sub.remove();
    };
  }, []);
  return enabled;
}

export async function isScreenReaderEnabled(): Promise<boolean> {
  try {
    return await AccessibilityInfo.isScreenReaderEnabled();
  } catch {
    return false;
  }
}

export function announce(message: string): void {
  if (Platform.OS === 'ios') {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  } else {
    AccessibilityInfo.announceForAccessibility(message);
  }
}
