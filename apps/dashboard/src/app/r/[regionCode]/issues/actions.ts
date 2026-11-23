'use server';

import { revalidatePath } from 'next/cache';
import { adminWrite, problemKey } from '../../../../lib/admin-api.ts';

export interface IssueActionState {
  ok: boolean;
  messageKey: string;
}

const num = (v: FormDataEntryValue | null): number | undefined => {
  const s = String(v ?? '').trim();
  if (s === '') return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};
const str = (v: FormDataEntryValue | null): string | undefined => {
  const s = String(v ?? '').trim();
  return s === '' ? undefined : s;
};

function done(regionCode: string, issueId: string, ok: string): IssueActionState {
  revalidatePath(`/r/${regionCode}/issues/${issueId}`);
  revalidatePath(`/r/${regionCode}/issues`);
  revalidatePath(`/r/${regionCode}/actions`);
  return { ok: true, messageKey: ok };
}

const fail = (body: unknown, status: number): IssueActionState => ({
  ok: false,
  messageKey:
    status === 422 && JSON.stringify(body).includes('measurements.')
      ? 'admin.inspect.measure_required'
      : (problemKey(body) ?? 'admin.login.failed'),
});

export async function issueAction(
  _prev: IssueActionState | null,
  form: FormData,
): Promise<IssueActionState> {
  const kind = String(form.get('kind') ?? '');
  const regionCode = String(form.get('region_code') ?? '');
  const issueId = String(form.get('issue_id') ?? '');
  if (kind === 'inspect') {
    const measurements: Record<string, unknown> = {};
    const kerb = num(form.get('kerb_height_cm'));
    const slope = num(form.get('slope_pct'));
    const width = num(form.get('effective_width_m'));
    if (kerb !== undefined) measurements.kerb_height_cm = kerb;
    if (slope !== undefined) measurements.slope_pct = slope;
    if (width !== undefined) measurements.effective_width_m = width;
    if (form.get('stairs_present') === 'on') measurements.stairs_present = true;
    const severity = num(form.get('severity'));
    const at = str(form.get('inspected_at'));
    const r = await adminWrite(
      `/v1/admin/issues/${encodeURIComponent(issueId)}/inspections`,
      'POST',
      {
        result: String(form.get('result') ?? ''),
        inspected_at: at ? new Date(at).toISOString() : new Date().toISOString(),
        measurements,
        ...(severity ? { severity } : {}),
        ...(str(form.get('construction_until'))
          ? { construction_until: str(form.get('construction_until')) }
          : {}),
        ...(str(form.get('note')) ? { note: str(form.get('note')) } : {}),
      },
    );
    return r.status === 200
      ? done(regionCode, issueId, 'admin.inspect.saved')
      : fail(r.body, r.status);
  }
  if (kind === 'plan') {
    const r = await adminWrite(`/v1/admin/issues/${encodeURIComponent(issueId)}/actions`, 'POST', {
      action_type: String(form.get('action_type') ?? ''),
      description: String(form.get('description') ?? '').trim(),
      planned_at: String(form.get('planned_at') ?? ''),
      ...(str(form.get('recheck_due_at'))
        ? { recheck_due_at: str(form.get('recheck_due_at')) }
        : {}),
    });
    return r.status === 201
      ? done(regionCode, issueId, 'admin.action.saved')
      : fail(r.body, r.status);
  }
  const actionId = String(form.get('action_id') ?? '');
  const version = String(form.get('row_version') ?? '');
  const body: Record<string, unknown> = {};
  if (kind === 'done') body.done_at = String(form.get('done_at') ?? '');
  if (kind === 'recheck') {
    body.recheck_result = String(form.get('recheck_result') ?? '');
    if (str(form.get('recheck_at'))) body.recheck_at = str(form.get('recheck_at'));
    const kerb = num(form.get('kerb_height_cm'));
    const slope = num(form.get('slope_pct'));
    const width = num(form.get('effective_width_m'));
    const m: Record<string, number> = {};
    if (kerb !== undefined) m.kerb_height_cm = kerb;
    if (slope !== undefined) m.slope_pct = slope;
    if (width !== undefined) m.effective_width_m = width;
    if (Object.keys(m).length) body.measurements = m;
  }
  const r = await adminWrite(
    `/v1/admin/actions/${encodeURIComponent(actionId)}`,
    'PATCH',
    body,
    version,
  );
  return r.status === 200
    ? done(regionCode, issueId, 'admin.action.saved')
    : fail(r.body, r.status);
}
