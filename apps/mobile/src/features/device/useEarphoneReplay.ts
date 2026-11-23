import { t } from '@modu/copy';
import { useEffect, useRef } from 'react';
import { remoteButtonSupported, startRemoteButton } from '../../platform/remote-button.ts';

export function useEarphoneReplay(active: boolean, onPress: () => void): void {
  const handler = useRef(onPress);
  useEffect(() => {
    handler.current = onPress;
  }, [onPress]);
  useEffect(() => {
    if (!active || !remoteButtonSupported()) return;
    return startRemoteButton(() => handler.current(), t('view.earphone.title'));
  }, [active]);
}
