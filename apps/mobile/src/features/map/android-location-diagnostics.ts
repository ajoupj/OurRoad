import { t } from '@modu/copy';
import type { AndroidForegroundPositionStatus } from './android-framework-position.ts';

type Provider =
  'foreground' | 'googleHigh' | 'googleBalanced' | 'system' | 'network' | 'networkUpdates' | 'gps';
type Outcome =
  'timeout' | 'empty' | 'stale' | 'invalid' | 'error' | 'disabled' | 'denied' | 'unavailable';

export type AndroidLocationDiagnostics = {
  permission: 'unknown' | 'granted' | 'fine' | 'coarse';
  services: 'unknown' | 'on' | 'off';
  providers: Partial<Record<Provider, { outcome: Outcome; code?: string; ageSeconds?: number }>>;
};

export function recordLocationOutcome(
  attempt: AndroidLocationDiagnostics | undefined,
  provider: Provider,
  outcome: Outcome,
  error?: unknown,
  timestamp?: number,
) {
  if (!attempt) return;
  const code = typeof error === 'object' && error && 'code' in error ? error.code : undefined;
  // Store native error identifiers only. Provider messages may contain device-specific details.
  attempt.providers[provider] =
    typeof code === 'string' && /^(?:ERR_|E_)[A-Z_0-9]{1,65}$/.test(code)
      ? { outcome, code }
      : { outcome };
  if (outcome === 'stale' && typeof timestamp === 'number' && Number.isFinite(timestamp)) {
    const result = attempt.providers[provider]!;
    result.ageSeconds = Math.floor((Date.now() - timestamp) / 1000);
  }
}

export function locationDiagnosticText(
  attempt: AndroidLocationDiagnostics,
  stream?: AndroidForegroundPositionStatus | null,
): string {
  const lines = [
    t('map.location.diag.permission', { value: t(`map.location.diag.${attempt.permission}`) }),
    t('map.location.diag.services', { value: t(`map.location.diag.${attempt.services}`) }),
  ];
  for (const provider of [
    'foreground',
    'gps',
    'networkUpdates',
    'network',
    'system',
    'googleHigh',
    'googleBalanced',
  ] as const) {
    const result = attempt.providers[provider];
    if (!result) continue;
    const status =
      typeof result.ageSeconds === 'number'
        ? t(result.ageSeconds >= 0 ? 'map.location.diag.stale_age' : 'map.location.diag.future', {
            seconds: Math.abs(result.ageSeconds),
          })
        : t(`map.location.diag.${result.outcome}`);
    lines.push(
      `${t(`map.location.diag.${provider}`)} · ${status}${result.code ? ` (${result.code})` : ''}`,
    );
  }
  if (stream) {
    lines.push(
      '',
      t('map.location.diag.stream_state', {
        active: t(stream.foreground ? 'map.location.diag.on' : 'map.location.diag.off'),
        watches: stream.watches,
      }),
    );
    for (const id of ['gps', 'network', 'fused'] as const) {
      const provider = stream.providers[id];
      if (!provider) continue;
      const label = t(`map.location.diag.stream_${id}`);
      const state =
        provider.state === 'disabled' && provider.registered
          ? t('map.location.diag.stream_disabled_registered')
          : t(`map.location.diag.stream_${provider.state}`);
      lines.push(
        t('map.location.diag.stream_provider', {
          label,
          state,
          callbacks: provider.callbacks,
          emitted: provider.emitted,
        }),
      );
      if (provider.stale > 0 || provider.invalid > 0)
        lines.push(
          t('map.location.diag.stream_rejected_fixes', {
            stale: provider.stale,
            invalid: provider.invalid,
          }),
        );
      if (provider.lastAgeMs !== null && (provider.stale > 0 || provider.invalid > 0))
        lines.push(
          t('map.location.diag.stream_age', { seconds: Math.round(provider.lastAgeMs / 1000) }),
        );
    }
  }
  return lines.join('\n');
}
