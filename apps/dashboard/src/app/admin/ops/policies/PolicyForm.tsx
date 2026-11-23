'use client';

import type { PolicyValues } from '@modu/contracts';
import { isCopyKey, t, type CopyKey } from '@modu/copy';
import { useActionState } from 'react';
import { createPolicy, type OpsActionState } from '../actions.ts';

export function PolicyForm({ version, values }: { version: string; values: PolicyValues }) {
  const [state, action, pending] = useActionState<OpsActionState | null, FormData>(
    createPolicy,
    null,
  );
  const field = { display: 'grid', gap: 'var(--space-1)' } as const;
  const w = values.server.priority?.weights;
  return (
    <form action={action} style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 520 }}>
      <input type="hidden" name="based_on" value={version} />
      <label>
        <input
          type="checkbox"
          name="env_ranking_enabled"
          defaultChecked={values.flags.env_ranking_enabled}
        />{' '}
        {t('admin.policies.env_ranking')}
      </label>
      <label style={field}>
        {t('admin.policies.slope')}
        <input
          name="slope"
          type="number"
          step="0.1"
          min="0"
          max="20"
          required
          defaultValue={values.thresholds.steep_slope_violation_abs_pct}
        />
      </label>
      <label style={field}>
        {t('admin.policies.kerb')}
        <input
          name="kerb"
          type="number"
          step="0.1"
          min="0"
          required
          defaultValue={values.thresholds.kerb_violation_cm}
        />
      </label>
      <label style={field}>
        {t('admin.policies.width')}
        <input
          name="width"
          type="number"
          step="0.05"
          min="0.1"
          required
          defaultValue={values.thresholds.width_violation_m}
        />
      </label>
      <label style={field}>
        {t('admin.policies.ai_min')}
        <input
          name="ai_min"
          type="number"
          step="0.01"
          min="0.5"
          max="0.95"
          required
          defaultValue={values.server.ai_confidence_min}
        />
      </label>
      {w ? (
        <fieldset style={{ display: 'grid', gap: 'var(--space-2)' }}>
          <legend>{t('admin.policies.weights')}</legend>
          {(Object.keys(w) as (keyof typeof w)[]).map((k) => (
            <label key={k} style={field}>
              {t(`admin.policies.weight.${k}` as CopyKey)}
              <input
                name={`w_${k}`}
                type="number"
                step="1"
                min="0"
                max="100"
                required
                defaultValue={w[k]}
              />
            </label>
          ))}
        </fieldset>
      ) : null}
      <label style={field}>
        {t('admin.policies.reason')}
        <textarea
          name="reason"
          required
          minLength={5}
          maxLength={300}
          placeholder={t('admin.policies.reason_hint')}
        />
      </label>
      <button type="submit" disabled={pending}>
        {t('admin.policies.save')}
      </button>
      {state ? (
        <p role={state.ok ? 'status' : 'alert'}>
          {state.messageKey && isCopyKey(state.messageKey) ? t(state.messageKey) : state.messageKey}
          {state.detail ? ` — ${state.detail}` : ''}
        </p>
      ) : null}
    </form>
  );
}
