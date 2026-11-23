import { AdminIssueDetail } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, getMe, sessionToken } from '../../../../../lib/admin-api.ts';
import { badge, issueTone, reportTone } from '../../../../../lib/status-tone.ts';
import { IssueForms } from '../IssueForms.tsx';

const label = (k: string) => t(k as CopyKey);
const WRITERS = new Set(['OPERATOR', 'MUNI_ADMIN', 'MUNI_OFFICER', 'FIELD_SURVEYOR']);

async function Detail({
  params,
}: {
  params: PageProps<'/r/[regionCode]/issues/[issueId]'>['params'];
}) {
  const { regionCode, issueId } = await params;
  const token = await sessionToken();
  const me = await getMe(token);
  const r = await apiCall(`/v1/admin/issues/${encodeURIComponent(issueId)}`, { token });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const d = AdminIssueDetail.parse(r.body);
  const writer = !!me && WRITERS.has(me.role);
  return (
    <>
      <header className="page-header">
        <Link className="back-link" href={`/r/${regionCode}/issues`}>
          {t('admin.issue.back')}
        </Link>
        <h1>
          {t('admin.issue.title', {
            segment: d.segment_name ?? d.segment_id,
            category: label(`report.category.${d.category}`),
          })}
        </h1>
        <p
          className={badge(issueTone(d.status))}
          style={{ margin: 0, width: 'fit-content' }}
          data-testid="issue-status"
        >
          {t('admin.issue.status', { status: label(`admin.issue.status.${d.status}`) })}
        </p>
      </header>

      <div className={writer ? 'two-col' : 'stack'}>
        {writer ? <IssueForms issue={d} /> : null}

        <div className="stack">
          <section aria-labelledby="ev-h" className="card">
            <h2 id="ev-h">{t('admin.issue.evidence')}</h2>
            {d.evidence.length === 0 ? (
              <p className="muted">{t('admin.issue.evidence.none')}</p>
            ) : (
              <ul data-testid="issue-evidence" className="timeline">
                {d.evidence.map((e, i) => (
                  <li key={i}>
                    {t('admin.issue.evidence.item', {
                      attribute: label(`admin.attr.${e.attribute}`),
                      status: label(`admin.evidence.${e.status}`),
                      value: e.value_num !== null ? ` ${e.value_num}` : '',
                    })}{' '}
                    {e.active ? null : (
                      <span className="muted">{t('admin.issue.evidence.inactive')}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="insp-h" className="card">
            <h2 id="insp-h">{t('admin.issue.inspections')}</h2>
            {d.inspections.length === 0 ? (
              <p className="muted">{t('admin.issue.inspections.none')}</p>
            ) : (
              <ol className="timeline">
                {d.inspections.map((i, k) => (
                  <li key={k}>
                    {i.inspected_at.slice(0, 16).replace('T', ' ')}{' '}
                    {label(`admin.inspect.result.${i.result}`)}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="rep-h" className="card">
            <h2 id="rep-h">{t('admin.issue.reports')}</h2>
            {d.reports.length === 0 ? <p className="muted">-</p> : null}
            <ul
              hidden={d.reports.length === 0}
              style={{
                margin: 0,
                paddingLeft: 'var(--space-5)',
                display: 'grid',
                gap: 'var(--space-2)',
              }}
            >
              {d.reports.map((r) => (
                <li key={r.report_id}>
                  <Link href={`/r/${regionCode}/reports/${r.report_id}`}>{r.public_code}</Link>{' '}
                  <span className={badge(reportTone(r.status))}>
                    {label(`admin.report.status.${r.status}`)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

export default function IssuePage({ params }: PageProps<'/r/[regionCode]/issues/[issueId]'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}
