import { AdminReportDetail } from '@modu/contracts';
import { isCopyKey, t, tSpeech, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, apiImage, getMe, sessionToken } from '../../../../../lib/admin-api.ts';
import { aiTone, badge, reportTone } from '../../../../../lib/status-tone.ts';
import { ReportActions } from './ReportActions.tsx';

const label = (key: string) => t(key as CopyKey);
const visionLabel = (raw: string) => {
  const key = `vision.label.${raw.replace(/ /g, '_')}`;
  return isCopyKey(key) ? t(key) : raw;
};
const PROCESSORS = new Set(['OPERATOR', 'MUNI_ADMIN', 'MUNI_OFFICER']);
const when = (iso: string) => iso.slice(0, 16).replace('T', ' ');

async function Detail({
  params,
}: {
  params: PageProps<'/r/[regionCode]/reports/[reportId]'>['params'];
}) {
  const { regionCode, reportId } = await params;
  const token = await sessionToken();
  const me = await getMe(token);
  const r = await apiCall(`/v1/admin/reports/${encodeURIComponent(reportId)}`, { token });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const d = AdminReportDetail.parse(r.body);
  const photo =
    d.photo?.viewable && me && PROCESSORS.has(me.role)
      ? await apiImage(`/v1/admin/reports/${d.report_id}/photos/${d.photo.photo_id}`, token)
      : null;
  const loc = {
    lat: d.location.lat.toFixed(6),
    lng: d.location.lng.toFixed(6),
    acc: d.location.accuracy_m === null ? '-' : Math.round(d.location.accuracy_m),
    source: label(`admin.report.location.${d.location.source}`),
  };
  return (
    <>
      <header className="page-header">
        <Link className="back-link" href={`/r/${regionCode}/reports`}>
          {t('admin.report.back')}
        </Link>
        <h1>
          {t('admin.report.detail.title', { code: d.public_code })}{' '}
          {d.is_demo ? <span className="badge-demo">{t('admin.reports.demo')}</span> : null}
        </h1>
        <div
          style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}
        >
          <p
            className={badge(reportTone(d.status))}
            style={{ margin: 0 }}
            data-testid="report-status"
          >
            {label(`admin.report.status.${d.status}`)}
            {d.final_type ? `, ${label(`report.category.${d.final_type}`)}` : null}
            {d.deleted ? `, ${t('admin.reports.deleted')}` : null}
          </p>
          <p className="page-sub">
            {t('admin.reports.col.created')} {when(d.created_at)}
          </p>
        </div>
      </header>

      <div className="two-col">
        <div className="stack">
          <section aria-labelledby="photo-h" className="card">
            <h2 id="photo-h">{t('admin.report.photo')}</h2>
            {d.restricted ? (
              <p className="muted">{t('admin.report.photo.hidden')}</p>
            ) : d.deleted ? (
              <p className="muted">{t('admin.reports.deleted')}</p>
            ) : d.photo?.blur_status === 'FAILED' ? (
              <p role="alert">{t('admin.reports.photo.failed')}</p>
            ) : photo ? (
              <img
                data-testid="report-photo"
                src={photo}
                alt={t('admin.report.photo.alt')}
                style={{
                  display: 'block',
                  maxWidth: '100%',
                  maxHeight: 520,
                  height: 'auto',
                  borderRadius: 'var(--radius-inner)',
                }}
              />
            ) : (
              <p className="muted">{t('admin.reports.photo.pending')}</p>
            )}
          </section>

          <section aria-labelledby="ai-h" className="card card-ai">
            <h2 id="ai-h">{t('admin.report.ai_title')}</h2>
            <p className={badge(aiTone(d.ai.status))} data-testid="ai-suggestion">
              {label(`admin.report.ai.${d.ai.status}`)}
              {d.ai.category ? `, ${label(`report.category.${d.ai.category}`)}` : ''}
              {d.ai.confidence !== null
                ? `, ${t('admin.report.ai.confidence', { value: d.ai.confidence.toFixed(2) })}`
                : ''}
            </p>
            {d.ai.rationale_ko ? <p>{d.ai.rationale_ko}</p> : null}
          </section>

          {d.device_ai_hint ? (
            <section
              aria-labelledby="device-ai-h"
              data-testid="device-ai-hint"
              className="card card-ai"
            >
              <h2 id="device-ai-h">{t('vision.admin_title')}</h2>
              <p>
                {d.device_ai_hint.labels.length
                  ? d.device_ai_hint.labels
                      .map((l) =>
                        t('vision.item', {
                          label: visionLabel(l.label),
                          pct: Math.round(l.confidence * 100),
                        }),
                      )
                      .join(', ')
                  : t('vision.none')}
              </p>
              <p className="muted">
                {t('vision.model', {
                  model: d.device_ai_hint.model_id,
                  version: d.device_ai_hint.model_version,
                })}
              </p>
            </section>
          ) : null}

          <section aria-labelledby="note-h" className="card">
            <h2 id="note-h">{t('admin.report.note')}</h2>
            <p
              data-testid="report-note"
              style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '60ch' }}
            >
              {d.restricted
                ? t('admin.report.photo.hidden')
                : d.deleted
                  ? t('admin.reports.deleted')
                  : (d.note ?? t('admin.report.no_note'))}
            </p>
          </section>
        </div>

        <div className="stack">
          {me && PROCESSORS.has(me.role) ? (
            <ReportActions
              report={d}
              canReopen={me.role === 'OPERATOR' || me.role === 'MUNI_ADMIN'}
            />
          ) : null}

          <section aria-labelledby="loc-h" className="card">
            <h2 id="loc-h">{t('admin.report.location')}</h2>
            <dl className="kv">
              <dt>{t('admin.report.location')}</dt>
              <dd aria-label={tSpeech('admin.report.location.value', loc)}>
                {t('admin.report.location.value', loc)}
              </dd>
              <dt>{t('admin.report.segment')}</dt>
              <dd>{d.segment?.name ?? t('admin.reports.no_segment')}</dd>
            </dl>
            <p className="muted" style={{ marginTop: 'var(--space-3)' }}>
              {t('admin.report.device_count', { n: d.device_report_count_30d })}
            </p>
          </section>

          <section aria-labelledby="issue-h" className="card">
            <h2 id="issue-h">{t('admin.report.issue')}</h2>
            {d.issue ? (
              <p>
                <Link href={`/r/${regionCode}/issues/${d.issue.issue_id}`}>
                  {t('admin.report.issue.value', {
                    status: label(`admin.issue.status.${d.issue.status}`),
                    n: d.issue.report_count,
                  })}
                </Link>
              </p>
            ) : (
              <p className="muted">-</p>
            )}
            {d.duplicate_of ? (
              <p>{t('admin.report.duplicate_of', { code: d.duplicate_of })}</p>
            ) : null}
          </section>

          <section aria-labelledby="dup-h" className="card">
            <h2 id="dup-h">{t('admin.report.duplicates')}</h2>
            {d.duplicate_candidates.length === 0 ? (
              <p className="muted">{t('admin.report.duplicates.none')}</p>
            ) : (
              <ul
                style={{
                  margin: 0,
                  paddingLeft: 'var(--space-5)',
                  display: 'grid',
                  gap: 'var(--space-2)',
                }}
              >
                {d.duplicate_candidates.map((c) => (
                  <li key={c.report_id}>
                    <Link href={`/r/${regionCode}/reports/${c.report_id}`}>{c.public_code}</Link>{' '}
                    <span className={badge(reportTone(c.status))}>
                      {label(`admin.report.status.${c.status}`)}
                    </span>
                    {c.category ? ` ${label(`report.category.${c.category}`)}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="hist-h" className="card">
            <h2 id="hist-h">{t('admin.report.history')}</h2>
            <ol className="timeline">
              {d.transitions.map((h, i) => (
                <li key={i}>
                  {t('admin.report.history.item', {
                    at: when(h.at),
                    from: h.from ? label(`admin.report.status.${h.from}`) : '-',
                    to: label(`admin.report.status.${h.to}`),
                  })}{' '}
                  <span className="muted">
                    ({label(`admin.report.history.actor.${h.actor_type}`)})
                  </span>
                  {h.reason ? `: ${h.reason}` : ''}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}

export default function ReportDetailPage({
  params,
}: PageProps<'/r/[regionCode]/reports/[reportId]'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}
