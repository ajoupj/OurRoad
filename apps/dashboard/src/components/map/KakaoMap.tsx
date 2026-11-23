'use client';

import { t } from '@modu/copy';
import {
  DEFAULT_MAP_CENTER,
  EMPTY_SCENE,
  MAP_LEVEL,
  MAP_LOAD_TIMEOUT_MS,
  mapStyle,
  mountModuMap,
  type LatLng,
  type MapScene,
  type MapWindow,
  type ModuMapController,
} from '@modu/ui/map';
import { Button } from '@modu/ui/web';
import { useEffect, useRef, useState } from 'react';

const PUBLIC_KEY = process.env.NEXT_PUBLIC_KAKAO_MAP_JS_KEY ?? '';

export interface KakaoMapProps {
  appKey?: string;
  scene?: MapScene;
  center?: LatLng;
  onShowList?: () => void;
  height?: number | string;
}

type Status = 'loading' | 'ready' | 'failed';

export function KakaoMap({
  appKey = PUBLIC_KEY,
  scene = EMPTY_SCENE,
  center = DEFAULT_MAP_CENTER,
  onShowList,
  height = 560,
}: KakaoMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const controller = useRef<ModuMapController | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>(appKey ? 'loading' : 'failed');
  const [level, setLevel] = useState<number>(MAP_LEVEL.initial);
  const { lat, lng } = center;

  useEffect(() => {
    const el = box.current;
    if (!appKey || !el) return undefined;
    let alive = true;
    el.replaceChildren();
    mountModuMap(window as unknown as MapWindow, el, {
      appKey,
      center: { lat, lng },
      level: MAP_LEVEL.initial,
      minLevel: MAP_LEVEL.min,
      maxLevel: MAP_LEVEL.max,
      style: mapStyle(),
      timeoutMs: MAP_LOAD_TIMEOUT_MS,
    }).then(
      (c) => {
        if (!alive) return;
        controller.current = c;
        setLevel(c.getLevel());
        setStatus('ready');
      },
      () => {
        if (alive) setStatus('failed');
      },
    );
    return () => {
      alive = false;
      controller.current?.clear();
      controller.current = null;
    };
  }, [appKey, attempt, lat, lng]);

  useEffect(() => {
    if (status === 'ready') controller.current?.setScene(scene);
  }, [status, scene]);

  const zoom = (dir: 'in' | 'out') => {
    const c = controller.current;
    if (c) setLevel(dir === 'in' ? c.zoomIn() : c.zoomOut());
  };

  const retry = () => {
    setAttempt((n) => n + 1);
    setStatus(appKey ? 'loading' : 'failed');
  };

  return (
    <section
      aria-label={t('map.title')}
      style={{
        position: 'relative',
        height,
        borderRadius: 'var(--radius-card)',
        overflow: 'hidden',
        background: 'var(--color-surface-map-base)',
      }}
    >
      {status === 'failed' ? (
        <div
          role="alert"
          data-map-state="failed"
          style={{
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'flex-start',
            gap: 'var(--space-3)',
            padding: 'var(--space-6)',
            background: 'var(--color-surface-sunken)',
          }}
        >
          <strong>{t('map.load_failed')}</strong>
          <span style={{ color: 'var(--color-ink-600)' }}>{t('map.load_failed.sub')}</span>
          <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
            {onShowList ? <Button onClick={onShowList}>{t('map.show_list')}</Button> : null}
            <Button variant={onShowList ? 'secondary' : 'primary'} onClick={retry}>
              {t('a11y.retry')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div
            ref={box}
            role="img"
            aria-label={t(onShowList ? 'map.a11y.summary' : 'map.a11y.summary_base')}
            data-map-state={status}
            style={{ position: 'absolute', inset: 0 }}
          />
          {status === 'loading' ? (
            <p
              role="status"
              style={{
                position: 'absolute',
                top: 'var(--space-4)',
                left: '50%',
                transform: 'translateX(-50%)',
                margin: 0,
                padding: 'var(--space-2) var(--space-4)',
                borderRadius: 'var(--radius-control)',
                background: 'var(--color-surface-card)',
                color: 'var(--color-ink-600)',
              }}
            >
              {t('map.loading')}
            </p>
          ) : (
            <div
              style={{
                position: 'absolute',
                right: 'var(--space-4)',
                bottom: 'var(--space-5)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-2)',
                zIndex: 10,
              }}
            >
              <Button
                variant="secondary"
                disabled={level <= MAP_LEVEL.min}
                onClick={() => zoom('in')}
              >
                {t('map.zoom_in')}
              </Button>
              <Button
                variant="secondary"
                disabled={level >= MAP_LEVEL.max}
                onClick={() => zoom('out')}
              >
                {t('map.zoom_out')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
