import { t, tSpeech } from '@modu/copy';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { announce } from '../../platform/a11y.ts';
import type { Here, HereFix } from './here.ts';

export function locationAccuracy(fix: HereFix | undefined) {
  if (!fix) return undefined;
  const meters = fix.accuracyM;
  if (!fix.approximatePermission && meters !== null && meters <= 50) return undefined;
  const inKm = meters !== null && meters >= 1000;
  const distance =
    meters === null ? null : inKm ? Math.round(meters / 100) / 10 : Math.round(meters);
  const key =
    meters === null
      ? 'map.location.unmeasured_accuracy'
      : inKm
        ? 'map.location.accuracy_km'
        : 'map.location.accuracy_m';
  const params = { distance: distance ?? '' };
  const grant = fix.approximatePermission ? t('map.location.approximate_grant') : '';
  return {
    screen: [t(key, params), grant].filter(Boolean).join(' · '),
    speech: [tSpeech(key, params), grant].filter(Boolean).join('. '),
    group: `${meters === null ? 'unknown' : inKm ? 'km' : 'm'}-${Boolean(grant)}`,
  };
}

export function useLocationAnnouncement(
  active: boolean,
  attempt: number,
  kind: Here['kind'],
  text: string | null | undefined,
  group?: string,
) {
  const last = useRef<{ key: string; approximate: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!active || Platform.OS === 'web') return;
    const key = `${attempt}|${group ?? text ?? kind}`;
    if (last.current?.key === key) return;
    const wasApproximate = last.current?.approximate;
    last.current = { key, approximate: group !== undefined };
    if (text && (attempt > 0 || kind !== 'locating')) announce(text);
    else if (kind === 'ok' && wasApproximate) announce(t('map.location.refined'));
    else if (kind === 'ok' && attempt > 0) announce(t('home.locate.done'));
  }, [active, attempt, kind, text, group]);
}
