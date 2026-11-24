import type { SubwayArrivalsResponse } from '@modu/contracts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '../../api/client.ts';
import { arrivalPollWindow, type ArrivalPollDeadline } from '../bus/arrival-poll-window.ts';
import { fetchSubwayArrivals } from './subway-arrivals';
import type { SubwayStation } from './subway.ts';

const LIVE_POLL_MS = 45_000;
const REFRESH_GRACE_MS = 4_000;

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
    expiresAt: number | null;
  }>();
  const [attempt, setAttempt] = useState(0);
  const nextPoll = useRef<ArrivalPollDeadline | null>(null);
  const name = station?.name;
  const linesKey = station?.lines.join('\u001f');
  const key = JSON.stringify([name, linesKey]);

  useEffect(() => {
    if (!snapshot || snapshot.expiresAt === null) return undefined;
    const timer = setTimeout(
      () => {
        setSnapshot((current) => (current === snapshot ? undefined : current));
      },
      Math.max(0, snapshot.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [snapshot]);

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
        response = await fetchSubwayArrivals(
          { station: name, lines: linesKey.split('\u001f') },
          request.signal,
        );
      } catch (error) {
        response =
          error instanceof ApiError && error.status === 404
            ? { status: 'unconfigured', groups: [], poll_after_s: null }
            : { status: 'error', groups: [], poll_after_s: 90 };
      }
      if (request.signal.aborted) return;
      const delay = response.poll_after_s === null ? null : response.poll_after_s * 1000;
      const now = Date.now();
      setSnapshot({
        key,
        response,
        expiresAt:
          response.status === 'live'
            ? now + Math.min(delay ?? LIVE_POLL_MS, LIVE_POLL_MS) + REFRESH_GRACE_MS
            : null,
      });
      nextPoll.current =
        delay !== null && (response.status === 'live' || response.status === 'none')
          ? { key, at: now + delay }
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
