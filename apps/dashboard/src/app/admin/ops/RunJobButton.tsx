'use client';

import type { JobName } from '@modu/contracts';
import { isCopyKey, t } from '@modu/copy';
import { useActionState } from 'react';
import { runJob, type OpsActionState } from './actions.ts';

export function RunJobButton({ job }: { job: JobName }) {
  const [state, action, pending] = useActionState<OpsActionState | null, FormData>(runJob, null);
  return (
    <form action={action}>
      <input type="hidden" name="job" value={job} />
      <button type="submit" disabled={pending}>
        {t('admin.ops.run')}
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
