import { OpsDataSourcesResponse, OpsJobsResponse } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../lib/admin-api.ts';
import { RunJobButton } from './RunJobButton.tsx';

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}퍼센트`);

async function Content() {
  const token = await sessionToken();
  const [s, j] = await Promise.all([
    apiCall('/v1/ops/data-sources', { token }),
    apiCall('/v1/ops/jobs', { token }),
  ]);
  if (s.status === 403 || j.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (s.status !== 200 || j.status !== 200) return <p role="alert">{t('admin.login.failed')}</p>;
  const sources = OpsDataSourcesResponse.parse(s.body).sources;
  const jobs = OpsJobsResponse.parse(j.body);
  return (
    <>
      <h2>{t('admin.ops.sources')}</h2>
      {sources.length === 0 ? (
        <p>{t('admin.ops.empty')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('admin.ops.source')}</th>
              <th scope="col">{t('admin.ops.license')}</th>
              <th scope="col">{t('admin.ops.last_success')}</th>
              <th scope="col">{t('admin.ops.last_run')}</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((src) => (
              <tr key={src.key}>
                <td>
                  {src.name}
                  <br />
                  <small>{src.provider}</small>
                  {src.accepted_for_ok ? <small>{`, ${t('admin.ops.accepted')}`}</small> : null}
                </td>
                <td>{src.license}</td>
                <td>
                  {src.last_success_at ?? t('admin.ops.never')}
                  {src.stale ? <strong>{` ${t('admin.ops.stale')}`}</strong> : null}
                </td>
                <td>
                  {src.last_run
                    ? `${src.last_run.status} ${src.last_run.started_at}${src.last_run.error ? ` (${src.last_run.error})` : ''}`
                    : t('admin.ops.never')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>{t('admin.ops.jobs')}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('admin.ops.job')}</th>
            <th scope="col">{t('admin.ops.status')}</th>
            <th scope="col">{t('admin.ops.queue')}</th>
            <th scope="col">{t('admin.ops.error')}</th>
            <th scope="col">{t('admin.ops.run')}</th>
          </tr>
        </thead>
        <tbody>
          {jobs.jobs.map((job) => (
            <tr key={job.job_id}>
              <td>
                {`${job.job_id} ${job.name}`}
                <br />
                <small>{t(`admin.ops.run_mode.${job.run_mode}` as CopyKey)}</small>
              </td>
              <td>
                {job.last_run_at
                  ? `${job.last_status ?? ''} ${job.last_run_at}`
                  : t('admin.ops.never')}
              </td>
              <td>
                {job.queue_depth === null ? '—' : `${job.queue_depth} / ${job.dead_letter ?? 0}`}
              </td>
              <td>{job.last_error ?? ''}</td>
              <td>{job.run_mode === 'inline' ? <RunJobButton job={job.name} /> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>{t('admin.ops.classify')}</h2>
      <dl>
        <dt>{t('admin.ops.blur_failed_24h')}</dt>
        <dd>{jobs.report_classify.blur_failed_24h}</dd>
        <dt>{t('admin.ops.uncertain_ratio_7d')}</dt>
        <dd>{pct(jobs.report_classify.uncertain_ratio_7d)}</dd>
        <dt>{t('admin.ops.quarantine_pending')}</dt>
        <dd>{jobs.report_classify.quarantine_pending}</dd>
      </dl>
    </>
  );
}

export default function OpsPage() {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1>{t('admin.ops.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content />
      </Suspense>
    </main>
  );
}
