import { AdminIssuesResponse } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { badge, issueTone } from '../../../../lib/status-tone.ts';

const label = (k: string) => t(k as CopyKey);

async function List({ params }: { params: PageProps<'/r/[regionCode]/issues'>['params'] }) {
  const { regionCode } = await params;
  const r = await apiCall(`/v1/admin/regions/${encodeURIComponent(regionCode)}/issues`, {
    token: await sessionToken(),
  });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const list = AdminIssuesResponse.parse(r.body);
  if (list.items.length === 0) return <p className="card muted">{t('admin.issues.empty')}</p>;
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{t('admin.issues.col.segment')}</th>
          <th scope="col">{t('admin.issues.col.category')}</th>
          <th scope="col">{t('admin.issues.col.status')}</th>
          <th scope="col">{t('admin.issues.col.reports')}</th>
          <th scope="col">{t('admin.issues.col.opened')}</th>
        </tr>
      </thead>
      <tbody>
        {list.items.map((i) => (
          <tr key={i.issue_id} data-testid="issue-row">
            <th scope="row">
              <Link href={`/r/${regionCode}/issues/${i.issue_id}`}>
                {i.segment_name ?? i.segment_id}
              </Link>
            </th>
            <td>{label(`report.category.${i.category}`)}</td>
            <td>
              <span className={badge(issueTone(i.status))}>
                {label(`admin.issue.status.${i.status}`)}
              </span>
            </td>
            <td>{i.report_count}</td>
            <td>{i.opened_at.slice(0, 10)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function IssuesPage({ params }: PageProps<'/r/[regionCode]/issues'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <header className="page-header">
        <h1>{t('admin.issues.title')}</h1>
      </header>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <List params={params} />
      </Suspense>
    </main>
  );
}
