'use client';

import { ActionType, type AdminIssueDetail } from '@modu/contracts';
import { isCopyKey, t, type CopyKey } from '@modu/copy';
import { useActionState } from 'react';
import { issueAction, type IssueActionState } from './actions.ts';

function Message({ state }: { state: IssueActionState | null }) {
  if (!state) return null;
  return (
    <p role={state.ok ? 'status' : 'alert'} className="card" style={{ margin: 0 }}>
      {isCopyKey(state.messageKey) ? t(state.messageKey) : t('admin.login.failed')}
    </p>
  );
}

function Measurements() {
  return (
    <div className="form-row">
      <label className="field">
        {t('admin.inspect.kerb')}
        <input name="kerb_height_cm" type="number" step="0.1" min={0} max={100} />
      </label>
      <label className="field">
        {t('admin.inspect.slope')}
        <input name="slope_pct" type="number" step="0.1" min={-100} max={100} />
      </label>
      <label className="field">
        {t('admin.inspect.width')}
        <input name="effective_width_m" type="number" step="0.01" min={0} max={20} />
      </label>
    </div>
  );
}

export function IssueForms({ issue }: { issue: AdminIssueDetail }) {
  const [state, action, pending] = useActionState<IssueActionState | null, FormData>(
    issueAction,
    null,
  );
  const hidden = (
    <>
      <input type="hidden" name="region_code" value={issue.region_code} />
      <input type="hidden" name="issue_id" value={issue.issue_id} />
    </>
  );
  const canInspect = issue.status === 'OPEN' || issue.status === 'INSPECTION_PENDING';
  const canPlan = issue.status === 'CONFIRMED' || issue.status === 'REOPENED';
  const openAction = issue.actions.find((a) => a.recheck_result === null);
  return (
    <div className="stack">
      <Message state={state} />
      {canInspect ? (
        <form action={action} aria-labelledby="inspect-h" className="card form-card">
          <h2 id="inspect-h">{t('admin.inspect.title')}</h2>
          {hidden}
          <input type="hidden" name="kind" value="inspect" />
          <div className="form-row">
            <label className="field">
              {t('admin.inspect.at')}
              <input name="inspected_at" type="datetime-local" />
            </label>
            <label className="field">
              {t('admin.inspect.result')}
              <select name="result" defaultValue="DEFECT_CONFIRMED">
                {(['DEFECT_CONFIRMED', 'NO_DEFECT', 'NEEDS_RECHECK'] as const).map((r) => (
                  <option key={r} value={r}>
                    {t(`admin.inspect.result.${r}` as CopyKey)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('admin.inspect.severity')}
              <select name="severity" defaultValue="">
                <option value="">-</option>
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {t(`admin.inspect.severity.${n}` as CopyKey)}
                  </option>
                ))}
              </select>
            </label>
            {issue.category === 'CONSTRUCTION' ? (
              <label className="field">
                {t('admin.inspect.construction_until')}
                <input name="construction_until" type="date" />
              </label>
            ) : null}
          </div>
          <Measurements />
          <label className="check">
            <input type="checkbox" name="stairs_present" />
            {t('admin.inspect.stairs')}
          </label>
          <label className="field">
            {t('admin.inspect.note')}
            <textarea name="note" maxLength={500} rows={3} />
          </label>
          <button type="submit" disabled={pending}>
            {t('admin.inspect.submit')}
          </button>
        </form>
      ) : null}
      {canPlan ? (
        <form action={action} aria-labelledby="plan-h" className="card form-card">
          <h2 id="plan-h">{t('admin.action.title')}</h2>
          {hidden}
          <input type="hidden" name="kind" value="plan" />
          <div className="form-row">
            <label className="field">
              {t('admin.action.type')}
              <select name="action_type" defaultValue="REPAIR">
                {ActionType.options.map((a) => (
                  <option key={a} value={a}>
                    {t(`admin.action.type.${a}` as CopyKey)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('admin.action.planned_at')}
              <input name="planned_at" type="date" required />
            </label>
            <label className="field">
              {t('admin.action.recheck_due_at')}
              <input name="recheck_due_at" type="date" />
            </label>
          </div>
          <label className="field">
            {t('admin.action.description')}
            <input name="description" maxLength={500} required />
          </label>
          <button type="submit" disabled={pending}>
            {t('admin.action.submit')}
          </button>
        </form>
      ) : null}
      {openAction && issue.status === 'ACTION_PLANNED' ? (
        <form action={action} className="card form-card">
          <div className="form-row">
            {hidden}
            <input type="hidden" name="kind" value="done" />
            <input type="hidden" name="action_id" value={openAction.action_id} />
            <input type="hidden" name="row_version" value={openAction.row_version} />
            <label className="field">
              {t('admin.action.done_at')}
              <input name="done_at" type="date" required />
            </label>
            <button type="submit" disabled={pending}>
              {t('admin.action.mark_done')}
            </button>
          </div>
        </form>
      ) : null}
      {openAction && issue.status === 'RECHECK_PENDING' ? (
        <form action={action} className="card form-card">
          {hidden}
          <input type="hidden" name="kind" value="recheck" />
          <input type="hidden" name="action_id" value={openAction.action_id} />
          <input type="hidden" name="row_version" value={openAction.row_version} />
          <label className="field">
            {t('admin.action.recheck_at')}
            <input name="recheck_at" type="date" />
          </label>
          <Measurements />
          <div className="form-row">
            <button type="submit" name="recheck_result" value="PASSED" disabled={pending}>
              {t('admin.action.recheck_passed')}
            </button>
            <button
              type="submit"
              name="recheck_result"
              value="FAILED"
              className="btn-secondary"
              disabled={pending}
            >
              {t('admin.action.recheck_failed')}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
