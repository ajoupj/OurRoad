import { t } from '@modu/copy';
import { useEffect, useRef, useState } from 'react';
import { announce } from '../../platform/a11y.ts';
import { lightAvailable, watchLight } from '../../platform/light.ts';
import { createLuxGate } from './lux.ts';

export function useAutoContrast(on: boolean): boolean {
  const [bright, setBright] = useState(false);
  const last = useRef(false);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    let stop = () => {};
    const gate = createLuxGate();
    void lightAvailable().then((ok) => {
      if (!ok || !alive) return;
      stop = watchLight((lux, at) => {
        const b = gate.feed(lux, at);
        if (b === last.current) return;
        last.current = b;
        setBright(b);
        announce(t(b ? 'view.auto_contrast.bright' : 'view.auto_contrast.back'));
      });
    });
    return () => {
      alive = false;
      stop();
      last.current = false;
      setBright(false);
    };
  }, [on]);
  return on && bright;
}
