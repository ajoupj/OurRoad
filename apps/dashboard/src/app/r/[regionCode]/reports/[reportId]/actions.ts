'use server';

import { ReportCategory } from '@modu/contracts';
import { revalidatePath } from 'next/cache';
import { adminWrite, problemKey } from '../../../../../lib/admin-api.ts';

export interface ReportActionState {
  ok: boolean;
  messageKey: string;
}

export async function reportAction(
  _prev: ReportActionState | null,
  form: FormData,
): Promise<ReportActionState> {
  const reportId = String(form.get('report_id') ?? '');
  const regionCode = String(form.get('region_code') ?? '');
  const version = String(form.get('row_version') ?? '');
  const kind = String(form.get('kind') ?? '');
  const reason = String(form.get('reason') ?? '').trim();
  const finalType = ReportCategory.safeParse(form.get('final_type'));
  let r;
  if (kind === 'merge') {
    r = await adminWrite(
      `/v1/admin/reports/${encodeURIComponent(reportId)}/merge`,
      'POST',
      { into_report_id: String(form.get('into_report_id') ?? '') },
      version,
    );
  } else {
    const body: Record<string, unknown> =
      kind === 'link'
        ? { to: 'LINKED', ...(finalType.success ? { final_type: finalType.data } : {}) }
        : kind === 'reject'
          ? { to: 'REJECTED', ...(reason ? { reason } : {}) }
          : kind === 'reopen'
            ? { to: 'IN_REVIEW', ...(reason ? { reason } : {}) }
            : { to: 'IN_REVIEW' };
    r = await adminWrite(
      `/v1/admin/reports/${encodeURIComponent(reportId)}/transitions`,
      'POST',
      body,
      version,
    );
  }
  if (r.status !== 200)
    return { ok: false, messageKey: problemKey(r.body) ?? 'admin.login.failed' };
  revalidatePath(`/r/${regionCode}/reports/${reportId}`);
  revalidatePath(`/r/${regionCode}/reports`);
  return { ok: true, messageKey: 'admin.report.action.done' };
}
