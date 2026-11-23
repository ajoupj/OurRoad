import { AdminActionsResponse } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { badge, issueTone } from '../../../../lib/status-tone.ts';

const label = (k: string) => t(k as CopyKey);

async function List({ params }: { params: PageProps<'/r/[regionCode]/actions'>['params'] }) {
  const { regionCode } = await params;
  const r = await apiCall(`/v1/admin/regions/${encodeURIComponent(regionCode)}/actions`, {
    token: await sessionToken(),
  });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const list = AdminActionsResponse.parse(r.body);
  if (list.items.length === 0) return <p className="card muted">{t('admin.actions.empty')}</p>;
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{t('admin.actions.col.segment')}</th>
          <th scope="col">{t('admin.actions.col.type')}</th>
          <th scope="col">{t('admin.actions.col.planned')}</th>
          <th scope="col">{t('admin.actions.col.done')}</th>
          <th scope="col">{t('admin.actions.col.due')}</th>
          <th scope="col">{t('admin.actions.col.state')}</th>
        </tr>
      </thead>
      <tbody>
        {list.items.map((a) => (
          <tr key={a.action_id} data-testid="action-row">
            <th scope="row">
              <Link href={`/r/${regionCode}/issues/${a.issue_id}`}>
                {a.segment_name ?? a.issue_id}
              </Link>
            </th>
            <td>
              {label(`admin.action.type.${a.action_type}`)}: {a.description}
            </td>
            <td>{a.planned_at}</td>
            <td>{a.done_at ?? '-'}</td>
            <td>
              {a.recheck_due_at}
              {a.overdue ? (
                <>
                  {' '}
                  <strong className="badge badge-danger">{t('admin.actions.overdue')}</strong>
                </>
              ) : null}
            </td>
            <td>
              <span className={badge(issueTone(a.issue_status))}>
                {label(`admin.issue.status.${a.issue_status}`)}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ActionsPage({ params }: PageProps<'/r/[regionCode]/actions'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <header className="page-header">
        <h1>{t('admin.actions.title')}</h1>
      </header>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <List params={params} />
      </Suspense>
    </main>
  );
}
