'use server';

import { JobName, OpsPoliciesResponse, type PolicyValues } from '@modu/contracts';
import { revalidatePath } from 'next/cache';
import { adminWrite, apiCall, problemKey, sessionToken } from '../../../lib/admin-api.ts';

export interface OpsActionState {
  ok: boolean;
  messageKey: string | null;
  detail?: string;
}

export async function runJob(
  _prev: OpsActionState | null,
  form: FormData,
): Promise<OpsActionState> {
  const job = JobName.safeParse(form.get('job'));
  if (!job.success) return { ok: false, messageKey: 'error.validation' };
  const r = await adminWrite(`/v1/ops/jobs/${job.data}/run`, 'POST', {});
  if (r.status !== 202) {
    const detail = (r.body as { detail?: string } | null)?.detail;
    return { ok: false, messageKey: problemKey(r.body) ?? 'admin.login.failed', detail };
  }
  revalidatePath('/admin/ops');
  return { ok: true, messageKey: 'admin.ops.ran', detail: (r.body as { summary: string }).summary };
}

const num = (form: FormData, k: string) => Number(form.get(k));

export async function createPolicy(
  _prev: OpsActionState | null,
  form: FormData,
): Promise<OpsActionState> {
  const token = await sessionToken();
  const cur = await apiCall('/v1/ops/policies', { token });
  if (cur.status !== 200)
    return { ok: false, messageKey: problemKey(cur.body) ?? 'admin.forbidden' };
  const active = OpsPoliciesResponse.parse(cur.body).active;
  if (!active) return { ok: false, messageKey: 'admin.policies.none' };
  const v: PolicyValues = structuredClone(active.values);
  v.flags.env_ranking_enabled = form.get('env_ranking_enabled') === 'on';
  v.thresholds.steep_slope_violation_abs_pct = num(form, 'slope');
  v.thresholds.kerb_violation_cm = num(form, 'kerb');
  v.thresholds.width_violation_m = num(form, 'width');
  v.server.ai_confidence_min = num(form, 'ai_min');
  if (v.server.priority) {
    for (const k of Object.keys(
      v.server.priority.weights,
    ) as (keyof typeof v.server.priority.weights)[]) {
      v.server.priority.weights[k] = num(form, `w_${k}`);
    }
  }
  const r = await adminWrite('/v1/ops/policies', 'POST', {
    based_on: String(form.get('based_on') ?? ''),
    reason: String(form.get('reason') ?? '').trim(),
    values: v,
  });
  if (r.status !== 201) {
    const detail = (r.body as { detail?: string } | null)?.detail;
    return { ok: false, messageKey: problemKey(r.body) ?? 'admin.login.failed', detail };
  }
  revalidatePath('/admin/ops/policies');
  return {
    ok: true,
    messageKey: 'admin.policies.saved',
    detail: (r.body as { version: string }).version,
  };
}
