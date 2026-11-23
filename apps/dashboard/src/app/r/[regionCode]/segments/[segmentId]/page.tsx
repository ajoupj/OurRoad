import { AdminSegmentDetail, PriorityFactorKey } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../../lib/admin-api.ts';

const label = (k: string) => t(k as CopyKey);
const cell = { textAlign: 'left', padding: 'var(--space-2)' } as const;
const head = { ...cell, borderBottom: '1px solid var(--color-line-divider)' } as const;
const section = { display: 'grid', gap: 'var(--space-2)' } as const;

async function Detail({
  params,
}: {
  params: PageProps<'/r/[regionCode]/segments/[segmentId]'>['params'];
}) {
  const { regionCode, segmentId } = await params;
  const r = await apiCall(`/v1/admin/segments/${encodeURIComponent(segmentId)}`, {
    token: await sessionToken(),
  });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const d = AdminSegmentDetail.parse(r.body);
  const pct = (p: number | null) => (p === null ? '-' : `${Math.round(p * 100)}`);
  return (
    <>
      <h1 style={{ margin: 0 }}>
        {d.name ?? t('admin.map.unnamed')}
        {d.is_demo ? (
          <span data-testid="demo-badge" className="badge-demo">
            {t('badge.demo')}
          </span>
        ) : null}
      </h1>
      <Link href={`/r/${encodeURIComponent(regionCode)}/map`}>{t('admin.segment.back')}</Link>

      <section aria-labelledby="sum-h" style={section} data-testid="segment-summary">
        <h2 id="sum-h" style={{ margin: 0 }}>
          {t('admin.segment.summary')}
        </h2>
        <p style={{ margin: 0 }}>
          {label(`admin.priorities.level.${d.vulnerability_level}`)}
          {d.score !== null ? `, ${t('admin.segment.score', { score: d.score })}` : ''}
          {d.priority_category ? `, ${label(`admin.priorities.tab.${d.priority_category}`)}` : ''}
          {`, ${t('admin.segment.length', { m: d.length_m })}`}
        </p>
        <p style={{ margin: 0 }} data-testid="segment-passable">
          {t(d.verified_passable ? 'admin.segment.passable.yes' : 'admin.segment.passable.no')}
        </p>
        {d.policy_version ? (
          <p style={{ margin: 0, color: 'var(--color-ink-600)' }}>
            {t('admin.map.policy', {
              version: d.policy_version,
              at: d.computed_at ? d.computed_at.slice(0, 16).replace('T', ' ') : '',
            })}
          </p>
        ) : (
          <p style={{ margin: 0 }}>{t('admin.segment.no_snapshot')}</p>
        )}
        {d.breakdown ? (
          <table data-testid="segment-breakdown" style={{ borderCollapse: 'collapse' }}>
            <caption style={{ textAlign: 'left', fontWeight: 700 }}>
              {t('admin.segment.breakdown')}
            </caption>
            <tbody>
              {PriorityFactorKey.options.map((k) => (
                <tr key={k}>
                  <th scope="row" style={{ ...cell, fontWeight: 500 }}>
                    {label(`admin.priorities.factor.${k}`)}
                  </th>
                  <td style={cell}>
                    {d.missing.includes(k)
                      ? t('admin.priorities.factor.missing', {
                          name: label(`admin.priorities.factor.${k}`),
                        })
                      : d.breakdown![k]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <p style={{ margin: 0 }} data-testid="segment-passed">
          {d.passed_30d === null
            ? t('admin.segment.passed.few')
            : t('admin.segment.passed', { n: d.passed_30d })}
          <span style={{ display: 'block', color: 'var(--color-ink-600)' }}>
            {t('admin.segment.passed.note')}
          </span>
        </p>
        {d.usage ? (
          <p style={{ margin: 0 }} data-testid="segment-usage">
            {d.usage.kind === 'VALUE'
              ? t('admin.segment.usage.VALUE', { n: d.usage.avg_daily })
              : label(`admin.segment.usage.${d.usage.kind}`)}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="attr-h" style={section}>
        <h2 id="attr-h" style={{ margin: 0 }}>
          {t('admin.segment.attributes')}
        </h2>
        {d.attributes.length === 0 ? (
          <p style={{ margin: 0 }}>{t('admin.segment.no_attributes')}</p>
        ) : (
          <table
            data-testid="segment-attributes"
            style={{ borderCollapse: 'collapse', width: '100%' }}
          >
            <thead>
              <tr>
                {['attr', 'status', 'value', 'source', 'verified', 'valid'].map((c) => (
                  <th key={c} scope="col" style={head}>
                    {label(`admin.segment.col.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.attributes.map((a) => (
                <tr key={a.attribute} data-testid="attribute-row">
                  <th scope="row" style={{ ...cell, fontWeight: 500 }}>
                    {label(`admin.attr.${a.attribute}`)}
                  </th>
                  <td style={cell}>
                    {t('admin.segment.status_counts', {
                      ok: a.ok,
                      violation: a.violation,
                      unknown: a.unknown,
                      total: a.total,
                    })}
                  </td>
                  <td style={cell}>
                    {a.value_min === null
                      ? '-'
                      : a.value_min === a.value_max
                        ? a.value_min
                        : `${a.value_min}~${a.value_max}`}
                  </td>
                  <td style={cell}>
                    {a.sources.map((s) => label(`admin.segment.source.${s}`)).join(', ')}
                  </td>
                  <td style={cell}>
                    {a.verified_from
                      ? a.verified_from === a.verified_to
                        ? a.verified_from
                        : `${a.verified_from}~${a.verified_to}`
                      : '-'}
                  </td>
                  <td style={cell}>{a.valid_until ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="iss-h" style={section}>
        <h2 id="iss-h" style={{ margin: 0 }}>
          {t('admin.segment.issues')}
        </h2>
        {d.issues.length === 0 ? (
          <p style={{ margin: 0 }}>{t('admin.segment.no_issues')}</p>
        ) : (
          <ul data-testid="segment-issues" style={{ margin: 0 }}>
            {d.issues.map((i) => (
              <li key={i.issue_id}>
                <Link href={`/r/${encodeURIComponent(regionCode)}/issues/${i.issue_id}`}>
                  {t('admin.segment.issue_row', {
                    category: label(`report.category.${i.category}`),
                    status: label(`admin.issue.status.${i.status}`),
                    n: i.report_count,
                    date: i.opened_on,
                  })}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="tl-h" style={section}>
        <h2 id="tl-h" style={{ margin: 0 }}>
          {t('admin.segment.timeline')}
        </h2>
        {d.timeline.length === 0 ? (
          <p style={{ margin: 0 }}>{t('admin.segment.no_timeline')}</p>
        ) : (
          <ol data-testid="segment-timeline" style={{ margin: 0 }}>
            {d.timeline.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                {e.at.slice(0, 10)} {label(`admin.segment.event.${e.kind}`)}
                {e.result
                  ? `, ${
                      e.kind === 'RECHECK'
                        ? label(`admin.segment.recheck.${e.result}`)
                        : label(`admin.inspect.result.${e.result}`)
                    }`
                  : ''}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="env-h" style={section}>
        <h2 id="env-h" style={{ margin: 0 }}>
          {t('admin.segment.env')}
        </h2>
        {d.environment ? (
          <ul data-testid="segment-env" style={{ margin: 0 }}>
            {d.environment.lst_observed ? (
              <li>
                {t('admin.segment.env.lst', {
                  p: pct(d.environment.lst_percentile),
                  date: d.environment.lst_observed,
                })}
              </li>
            ) : null}
            {d.environment.ndvi_observed ? (
              <li>
                {t('admin.segment.env.ndvi', {
                  p: pct(d.environment.ndvi_percentile),
                  date: d.environment.ndvi_observed,
                })}
              </li>
            ) : null}
          </ul>
        ) : (
          <p style={{ margin: 0 }}>{t('admin.segment.env.none')}</p>
        )}
      </section>
    </>
  );
}

export default function SegmentPage({ params }: PageProps<'/r/[regionCode]/segments/[segmentId]'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}
