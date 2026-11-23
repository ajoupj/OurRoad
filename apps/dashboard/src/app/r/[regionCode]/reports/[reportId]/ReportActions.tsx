'use client';

import { ReportCategory, type AdminReportDetail } from '@modu/contracts';
import { isCopyKey, t, type CopyKey } from '@modu/copy';
import { useActionState } from 'react';
import { reportAction, type ReportActionState } from './actions.ts';

export function ReportActions({
  report,
  canReopen,
}: {
  report: AdminReportDetail;
  canReopen: boolean;
}) {
  const [state, action, pending] = useActionState<ReportActionState | null, FormData>(
    reportAction,
    null,
  );
  const hidden = (
    <>
      <input type="hidden" name="report_id" value={report.report_id} />
      <input type="hidden" name="region_code" value={report.region_code} />
      <input type="hidden" name="row_version" value={report.row_version} />
    </>
  );
  const open = report.status === 'RECEIVED' || report.status === 'IN_REVIEW';
  return (
    <section aria-labelledby="actions-h" className="card">
      <h2 id="actions-h">{t('admin.report.actions')}</h2>
      <div className="action-list">
        {report.status === 'RECEIVED' ? (
          <form action={action}>
            {hidden}
            <input type="hidden" name="kind" value="review" />
            <button type="submit" disabled={pending}>
              {t('admin.report.action.start_review')}
            </button>
          </form>
        ) : null}
        {open && !report.deleted ? (
          <form action={action}>
            {hidden}
            <input type="hidden" name="kind" value="link" />
            <label>
              {t('admin.report.action.final_type')}
              <select
                name="final_type"
                defaultValue={report.final_type ?? report.ai.category ?? ''}
                required
              >
                <option value="" disabled>
                  -
                </option>
                {ReportCategory.options.map((c) => (
                  <option key={c} value={c}>
                    {t(`report.category.${c}` as CopyKey)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={pending}>
              {t('admin.report.action.link')}
            </button>
          </form>
        ) : null}
        {open ? (
          <form action={action}>
            {hidden}
            <input type="hidden" name="kind" value="reject" />
            <label>
              {t('admin.report.action.reason')}
              <input name="reason" minLength={5} maxLength={200} required />
            </label>
            <button type="submit" className="btn-danger" disabled={pending}>
              {t('admin.report.action.reject')}
            </button>
          </form>
        ) : null}
        {open && report.duplicate_candidates.length > 0 ? (
          <form action={action}>
            {hidden}
            <input type="hidden" name="kind" value="merge" />
            <label>
              {t('admin.report.action.merge_into')}
              <select name="into_report_id" required>
                {report.duplicate_candidates.map((c) => (
                  <option key={c.report_id} value={c.report_id}>
                    {c.public_code}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn-secondary" disabled={pending}>
              {t('admin.report.action.merge')}
            </button>
          </form>
        ) : null}
        {report.status === 'REJECTED' && canReopen ? (
          <form action={action}>
            {hidden}
            <input type="hidden" name="kind" value="reopen" />
            <label>
              {t('admin.report.action.reason')}
              <input name="reason" minLength={5} maxLength={200} required />
            </label>
            <button type="submit" className="btn-secondary" disabled={pending}>
              {t('admin.report.action.reopen')}
            </button>
          </form>
        ) : null}
      </div>
      {report.status === 'LINKED' || report.status === 'DUPLICATE' ? (
        <p className="muted">{t('admin.report.action.terminal')}</p>
      ) : null}
      {state ? (
        <p role={state.ok ? 'status' : 'alert'} style={{ marginTop: 'var(--space-3)' }}>
          {isCopyKey(state.messageKey) ? t(state.messageKey) : t('admin.login.failed')}
        </p>
      ) : null}
    </section>
  );
}
