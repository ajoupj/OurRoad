import {
  AdminReportsResponse,
  ReportAiStatus,
  ReportCategory,
  ReportStatus,
  type AdminReportItem,
} from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { aiTone, badge, reportTone } from '../../../../lib/status-tone.ts';

type Search = Record<string, string | string[] | undefined>;
const FILTER_KEYS = [
  'status',
  'ai_status',
  'category',
  'from',
  'to',
  'confidence_lt',
  'has_note',
  'q',
  'sort',
] as const;

function query(sp: Search, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = sp[k];
    if (typeof v === 'string' && v !== '') p.set(k, v);
  }
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const label = (key: string) => t(key as CopyKey);

function photoCell(r: AdminReportItem): string {
  if (r.deleted) return t('admin.reports.deleted');
  if (r.blur_failed) return t('admin.reports.photo.failed');
  return t('admin.reports.photo.ok');
}

function Filters({ regionCode, sp }: { regionCode: string; sp: Search }) {
  const v = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  return (
    <form
      method="get"
      action={`/r/${regionCode}/reports`}
      aria-label={t('admin.reports.filters')}
      className="filter-card form-row"
    >
      <label className="field">
        {t('admin.reports.filter.status')}
        <select name="status" defaultValue={v('status')}>
          <option value="">{t('admin.reports.filter.any')}</option>
          {ReportStatus.options.map((s) => (
            <option key={s} value={s}>
              {label(`admin.report.status.${s}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {t('admin.reports.filter.ai_status')}
        <select name="ai_status" defaultValue={v('ai_status')}>
          <option value="">{t('admin.reports.filter.any')}</option>
          {ReportAiStatus.options.map((s) => (
            <option key={s} value={s}>
              {label(`admin.report.ai.${s}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {t('admin.reports.filter.category')}
        <select name="category" defaultValue={v('category')}>
          <option value="">{t('admin.reports.filter.any')}</option>
          {ReportCategory.options.map((c) => (
            <option key={c} value={c}>
              {label(`report.category.${c}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {t('admin.reports.filter.from')}
        <input type="date" name="from" defaultValue={v('from')} />
      </label>
      <label className="field">
        {t('admin.reports.filter.to')}
        <input type="date" name="to" defaultValue={v('to')} />
      </label>
      <label className="field">
        {t('admin.reports.filter.q')}
        <input
          name="q"
          defaultValue={v('q')}
          placeholder="R-0000-00"
          pattern="R-[0-9A-Z]{4}-[0-9A-Z]{2}"
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          name="confidence_lt"
          value="0.7"
          defaultChecked={v('confidence_lt') !== ''}
        />
        {t('admin.reports.filter.low_confidence')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          name="has_note"
          value="true"
          defaultChecked={v('has_note') === 'true'}
        />
        {t('admin.reports.filter.has_note')}
      </label>
      <label className="field">
        {t('admin.reports.filter.sort')}
        <select name="sort" defaultValue={v('sort') || 'review_first'}>
          <option value="review_first">{t('admin.reports.filter.sort.review_first')}</option>
          <option value="created_at_desc">{t('admin.reports.filter.sort.created_at_desc')}</option>
        </select>
      </label>
      <button type="submit">{t('admin.reports.filter.apply')}</button>
      <Link href={`/r/${regionCode}/reports`}>{t('admin.reports.filter.reset')}</Link>
    </form>
  );
}

async function List({ regionCode, sp }: { regionCode: string; sp: Search }) {
  const token = await sessionToken();
  const cursor = typeof sp.cursor === 'string' ? sp.cursor : undefined;
  const r = await apiCall(
    `/v1/admin/regions/${encodeURIComponent(regionCode)}/reports${query(sp, cursor ? { cursor } : {})}`,
    { token },
  );
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status === 404) return <p role="alert">{t('error.not_found')}</p>;
  if (r.status === 422) return <p role="alert">{t('error.validation')}</p>;
  if (r.status !== 200) return <p role="alert">{t('admin.login.failed')}</p>;
  const page = AdminReportsResponse.parse(r.body);
  return (
    <>
      <p role="status" style={{ margin: 0, fontWeight: 700 }}>
        {t('admin.reports.count', { n: page.total_estimate })}
      </p>
      {page.items.length === 0 ? (
        <p data-testid="reports-empty">{t('admin.reports.empty')}</p>
      ) : (
        <table data-testid="reports-table">
          <thead>
            <tr>
              <th scope="col">{t('admin.reports.col.code')}</th>
              <th scope="col">{t('admin.reports.col.status')}</th>
              <th scope="col">{t('admin.reports.col.created')}</th>
              <th scope="col">{t('admin.reports.col.photo')}</th>
              <th scope="col">{t('admin.reports.col.ai_status')}</th>
              <th scope="col">{t('admin.reports.col.ai_type')}</th>
              <th scope="col">{t('admin.reports.col.final_type')}</th>
              <th scope="col">{t('admin.reports.col.segment')}</th>
              <th scope="col">{t('admin.reports.col.duplicates')}</th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((i) => (
              <tr key={i.report_id} data-testid="report-row" data-ai-status={i.ai_status}>
                <th scope="row">
                  <Link href={`/r/${regionCode}/reports/${i.report_id}`}>{i.public_code}</Link>
                  {i.is_demo ? (
                    <>
                      {' '}
                      <span className="badge-demo">{t('admin.reports.demo')}</span>
                    </>
                  ) : null}
                </th>
                <td>
                  <span className={badge(reportTone(i.status))}>
                    {label(`admin.report.status.${i.status}`)}
                  </span>
                </td>
                <td className="nowrap">{i.created_at.slice(0, 16).replace('T', ' ')}</td>
                <td className={i.blur_failed || i.deleted ? 'muted' : undefined}>{photoCell(i)}</td>
                <td>
                  <span className={badge(aiTone(i.ai_status))}>
                    {label(`admin.report.ai.${i.ai_status}`)}
                  </span>
                </td>
                <td>
                  {i.ai_type
                    ? `${label(`report.category.${i.ai_type}`)}${
                        i.ai_confidence !== null ? ` (${i.ai_confidence.toFixed(2)})` : ''
                      }`
                    : '-'}
                </td>
                <td>{i.final_type ? label(`report.category.${i.final_type}`) : '-'}</td>
                <td>{i.segment_name ?? t('admin.reports.no_segment')}</td>
                <td>{i.duplicate_candidate_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {page.next_cursor ? (
        <Link href={`/r/${regionCode}/reports${query(sp, { cursor: page.next_cursor })}`}>
          {t('admin.reports.more')}
        </Link>
      ) : null}
    </>
  );
}

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<'/r/[regionCode]/reports'>['params'];
  searchParams: PageProps<'/r/[regionCode]/reports'>['searchParams'];
}) {
  const { regionCode } = await params;
  const sp = await searchParams;
  return (
    <>
      <Filters regionCode={regionCode} sp={sp} />
      <List regionCode={regionCode} sp={sp} />
    </>
  );
}

export default function ReportsPage({
  params,
  searchParams,
}: PageProps<'/r/[regionCode]/reports'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <header className="page-header">
        <h1>{t('admin.reports.title')}</h1>
      </header>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
