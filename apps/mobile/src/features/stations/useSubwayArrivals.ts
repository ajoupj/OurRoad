import { SubwayArrivalsResponse } from '@modu/contracts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api, ApiError } from '../../api/client.ts';
import type { SubwayStation } from './subway.ts';

function getForeground(): boolean {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}

function subscribeForeground(listener: () => void): () => void {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
}

export function useSubwayArrivals(station: SubwayStation | undefined, active: boolean) {
  const foreground = useSyncExternalStore(subscribeForeground, getForeground, getForeground);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    response: SubwayArrivalsResponse;
  }>();
  const name = station?.name;
  const linesKey = station?.lines.join('\u001f');
  const key = `${station?.id ?? ''}:${name}:${linesKey}`;

  useEffect(() => {
    if (!active || !foreground || !name || !linesKey) return;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      let response: SubwayArrivalsResponse;
      try {
        response = await api.post(
          '/v1/stations/arrivals',
          { station: name, lines: linesKey.split('\u001f') },
          SubwayArrivalsResponse,
          request.signal,
        );
      } catch (error) {
        response =
          error instanceof ApiError && error.status === 404
            ? { status: 'unconfigured', groups: [], poll_after_s: null }
            : { status: 'error', groups: [], poll_after_s: 90 };
      }
      if (request.signal.aborted) return;
      setSnapshot({ key, response });
      if (response.poll_after_s !== null) timer = setTimeout(poll, response.poll_after_s * 1000);
    };

    void poll();
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [active, foreground, name, linesKey, key]);

  if (station && !linesKey) return { status: 'unavailable' as const, groups: [] };
  return active && snapshot?.key === key ? snapshot.response : undefined;
}
