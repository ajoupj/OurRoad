import { SubwayArrivalsResponse } from '@modu/contracts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api, ApiError } from '../../api/client.ts';
import { arrivalPollWindow, type ArrivalPollDeadline } from '../bus/arrival-poll-window.ts';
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
  const [attempt, setAttempt] = useState(0);
  const nextPoll = useRef<ArrivalPollDeadline | null>(null);
  const name = station?.name;
  const linesKey = station?.lines.join('\u001f');
  const key = JSON.stringify([name, linesKey]);

  useEffect(() => {
    const enabled = active && foreground;
    const cached = arrivalPollWindow(
      nextPoll,
      (key) => setSnapshot((previous) => (previous?.key === key ? undefined : previous)),
      enabled && name && linesKey ? key : undefined,
    );
    if (!enabled || !name || !linesKey) {
      if (!cached) return;
      const expiry = setTimeout(cached.expire, cached.wait);
      return () => clearTimeout(expiry);
    }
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
      const delay = response.poll_after_s === null ? null : response.poll_after_s * 1000;
      nextPoll.current =
        delay !== null && (response.status === 'live' || response.status === 'none')
          ? { key, at: Date.now() + delay }
          : null;
      if (delay !== null) timer = setTimeout(poll, delay);
    };

    if (cached) {
      timer = setTimeout(() => {
        if (cached.wait === 0) cached.expire();
        void poll();
      }, cached.wait);
    } else {
      void poll();
    }
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [active, foreground, name, linesKey, key, attempt]);

  const retry = () => {
    nextPoll.current = null;
    setSnapshot(undefined);
    setAttempt((previous) => previous + 1);
  };
  const arrivals =
    station && !linesKey
      ? { status: 'unavailable' as const, groups: [] }
      : active && snapshot?.key === key
        ? snapshot.response
        : undefined;
  return { arrivals, retry };
}
