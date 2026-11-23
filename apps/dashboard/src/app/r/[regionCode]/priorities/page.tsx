import {
  AdminPrioritiesResponse,
  PriorityCategory,
  PriorityFactorKey,
  type AdminPriorityItem,
  type VulnerabilityLevel,
} from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';

const label = (k: string) => t(k as CopyKey);

const LEVEL_COLOR: Record<VulnerabilityLevel, string> = {
  VERY_HIGH: 'var(--color-vuln--v-e-r-y_-h-i-g-h)',
  HIGH: 'var(--color-vuln--h-i-g-h)',
  CAUTION: 'var(--color-vuln--c-a-u-t-i-o-n)',
  GOOD: 'var(--color-vuln--g-o-o-d)',
  NO_DATA: 'var(--color-vuln--n-o_-d-a-t-a)',
};

type Search = Awaited<PageProps<'/r/[regionCode]/priorities'>['searchParams']>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function Tabs({ regionCode, current }: { regionCode: string; current: string | null }) {
  const tabs: { key: string | null; text: string }[] = [
    { key: null, text: t('admin.priorities.tab.all') },
    ...PriorityCategory.options.map((c) => ({ key: c, text: label(`admin.priorities.tab.${c}`) })),
  ];
  return (
    <nav aria-label={t('admin.priorities.col.category')}>
      <ul className="pill-tabs">
        {tabs.map((tab) => (
          <li key={tab.key ?? 'all'}>
            <Link
              href={`/r/${regionCode}/priorities${tab.key ? `?category=${tab.key}` : ''}`}
              aria-current={tab.key === current ? 'page' : undefined}
            >
              {tab.text}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Breakdown({
  item,
  weights,
}: {
  item: AdminPriorityItem;
  weights: Record<string, number>;
}) {
  return (
    <ul
      className="factor-list"
      style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-1)' }}
    >
      {PriorityFactorKey.options.map((k) => {
        const name = label(`admin.priorities.factor.${k}`);
        const weight = weights[k] ?? 0;
        const pts = item.breakdown[k];
        const missing = item.missing.includes(k);
        const text = missing
          ? t('admin.priorities.factor.missing', { name })
          : t('admin.priorities.factor.points', { name, points: pts, weight });
        return (
          <li key={k} data-testid={`factor-${k}`} style={{ display: 'grid', gap: 2 }}>
            <span>{text}</span>
            <span aria-hidden className="factor-track">
              <span
                className="factor-fill"
                style={{ width: `${weight > 0 ? Math.round((pts / weight) * 100) : 0}%` }}
              />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

async function List({ regionCode, sp }: { regionCode: string; sp: Search }) {
  const raw = one(sp.category);
  const category = PriorityCategory.safeParse(raw).success ? (raw as string) : null;
  const cursor = one(sp.cursor);
  const qs = new URLSearchParams();
  if (category) qs.set('category', category);
  if (cursor && /^\d{1,6}$/.test(cursor)) qs.set('cursor', cursor);
  const r = await apiCall(
    `/v1/admin/regions/${encodeURIComponent(regionCode)}/priorities${qs.size ? `?${qs}` : ''}`,
    { token: await sessionToken() },
  );
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const page = AdminPrioritiesResponse.parse(r.body);
  const weights = page.weights;
  return (
    <>
      <Tabs regionCode={regionCode} current={category} />
      {page.policy_version && weights ? (
        <div data-testid="priority-policy" style={{ display: 'grid', gap: 'var(--space-1)' }}>
          <p style={{ margin: 0 }}>
            {t('admin.priorities.policy', {
              version: page.policy_version,
              at: page.computed_at ? page.computed_at.slice(0, 16).replace('T', ' ') : '',
            })}
          </p>
          <p style={{ margin: 0 }}>
            {t('admin.priorities.weights', {
              d: weights.defect_confirmed,
              i: weights.traffic_impact,
              f: weights.report_frequency,
              u: weights.usage_demand,
              e: weights.env_burden,
            })}
          </p>
          <p style={{ margin: 0, fontWeight: 700 }}>
            {page.weights_status === 'CONFIRMED'
              ? t('admin.priorities.weights_confirmed')
              : t('admin.priorities.weights_proposed')}
          </p>
        </div>
      ) : null}
      {page.policy_version === null ? (
        <p>{t('admin.priorities.empty')}</p>
      ) : page.items.length === 0 ? (
        <p>{t('admin.priorities.empty_tab')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('admin.priorities.col.rank')}</th>
              <th scope="col">{t('admin.priorities.col.segment')}</th>
              <th scope="col">{t('admin.priorities.col.category')}</th>
              <th scope="col">{t('admin.priorities.col.score')}</th>
              <th scope="col">{t('admin.priorities.col.breakdown')}</th>
              <th scope="col">{t('admin.priorities.col.issues')}</th>
              <th scope="col">{t('admin.priorities.col.inspected')}</th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((i) => (
              <tr key={i.segment_id} data-testid="priority-row" style={{ verticalAlign: 'top' }}>
                <td>{i.rank}</td>
                <th scope="row">{i.name ?? i.segment_id}</th>
                <td>
                  {i.priority_category ? label(`admin.priorities.tab.${i.priority_category}`) : ''}
                </td>
                <td>
                  <span
                    data-testid="priority-score"
                    style={{
                      borderLeft: `6px solid ${LEVEL_COLOR[i.vulnerability_level]}`,
                      paddingLeft: 'var(--space-2)',
                    }}
                  >
                    {t('admin.priorities.score', {
                      score: i.score,
                      level: label(`admin.priorities.level.${i.vulnerability_level}`),
                    })}
                  </span>
                  <br />
                  <span>{t('admin.priorities.reports', { count: i.report_count })}</span>
                  <br />
                  <span data-testid="priority-usage">
                    {i.usage.kind === 'VALUE'
                      ? t('admin.priorities.usage.VALUE', { count: i.usage.avg_daily })
                      : label(`admin.priorities.usage.${i.usage.kind}`)}
                  </span>
                </td>
                <td>
                  <Breakdown item={i} weights={weights ?? {}} />
                </td>
                <td>
                  {i.open_issues.length === 0 ? (
                    t('admin.priorities.issues.none')
                  ) : (
                    <ul style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
                      {i.open_issues.map((x) => (
                        <li key={x.issue_id}>
                          <Link href={`/r/${regionCode}/issues/${x.issue_id}`}>
                            {label(`report.category.${x.category}`)}:{' '}
                            {label(`admin.issue.status.${x.status}`)}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td>{i.last_inspected_on ?? t('admin.priorities.inspected.none')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {page.no_data_count > 0 ? (
        <p data-testid="priority-no-data">
          {t('admin.priorities.no_data_count', { count: page.no_data_count })}
        </p>
      ) : null}
      {page.next_cursor ? (
        <Link
          href={`/r/${regionCode}/priorities?${new URLSearchParams({
            ...(category ? { category } : {}),
            cursor: page.next_cursor,
          })}`}
        >
          {t('admin.priorities.more')}
        </Link>
      ) : null}
    </>
  );
}

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<'/r/[regionCode]/priorities'>['params'];
  searchParams: PageProps<'/r/[regionCode]/priorities'>['searchParams'];
}) {
  const { regionCode } = await params;
  const sp = await searchParams;
  return <List regionCode={regionCode} sp={sp} />;
}

export default function PrioritiesPage({
  params,
  searchParams,
}: PageProps<'/r/[regionCode]/priorities'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.priorities.title')}</h1>
      <p role="note" style={{ margin: 0 }}>
        {t('admin.priorities.notice')}
      </p>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
