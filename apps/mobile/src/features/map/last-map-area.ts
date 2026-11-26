import { t } from '@modu/copy';
import { useEffect, useState } from 'react';

export const COARSE_MAP_CACHE_MS = 10 * 60_000;

export function useLastMapArea(at?: number) {
  const [now, setNow] = useState(Date.now);
  const age = at === undefined ? undefined : Math.max(0, now - at);
  const expired = age !== undefined && age > COARSE_MAP_CACHE_MS;
  const minutes = age === undefined ? undefined : Math.floor(age / 60_000);
  useEffect(() => {
    if (at === undefined) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      const ageMs = Math.max(0, time - at);
      if (ageMs > COARSE_MAP_CACHE_MS) return;
      const next = Math.min(
        at + (Math.floor(ageMs / 60_000) + 1) * 60_000,
        at + COARSE_MAP_CACHE_MS + 1,
      );
      timer = setTimeout(tick, Math.max(1, next - time));
    };
    let timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [at]);
  if (expired) return { expired, text: t('map.location.last_area_expired') };
  if (minutes === undefined) return { expired, text: undefined };
  return {
    expired,
    text: minutes
      ? t('map.location.last_area_age', { minutes })
      : t('map.location.last_area_recent'),
  };
}
