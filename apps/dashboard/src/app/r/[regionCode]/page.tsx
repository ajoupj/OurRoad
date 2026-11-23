import { AdminPrioritiesResponse, AdminRegionSummary } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense, type CSSProperties } from 'react';
import { apiCall, sessionToken } from '../../../lib/admin-api.ts';

const label = (k: string) => t(k as CopyKey);
const LEVELS = ['VERY_HIGH', 'HIGH', 'CAUTION', 'GOOD', 'NO_DATA'] as const;
const LEVEL_COLOR: Record<(typeof LEVELS)[number], string> = {
  VERY_HIGH: 'var(--color-vuln--v-e-r-y_-h-i-g-h)',
  HIGH: 'var(--color-vuln--h-i-g-h)',
  CAUTION: 'var(--color-vuln--c-a-u-t-i-o-n)',
  GOOD: 'var(--color-vuln--g-o-o-d)',
  NO_DATA: 'var(--color-vuln--n-o_-d-a-t-a)',
};

function Demo({ on }: { on: boolean }) {
  return on ? (
    <span data-testid="demo-badge" className="badge-demo">
      {t('admin.overview.demo_badge')}
    </span>
  ) : null;
}

function Tile({
  title,
  n,
  href,
  demo,
  testId,
}: {
  title: string;
  n: number;
  href: string;
  demo: boolean;
  testId: string;
}) {
  return (
    <li data-testid={testId} className="stat-card">
      <span className="stat-ball" aria-hidden="true" />
      <Link href={href}>{title}</Link>
      <p className="stat-value">
        {t('admin.overview.kpi.count', { n })}
        <Demo on={demo} />
      </p>
    </li>
  );
}

async function Overview({ regionCode }: { regionCode: string }) {
  const token = await sessionToken();
  const r = await apiCall(`/v1/admin/regions/${encodeURIComponent(regionCode)}/summary`, { token });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const s = AdminRegionSummary.parse(r.body);
  const p = await apiCall(
    `/v1/admin/regions/${encodeURIComponent(regionCode)}/priorities?limit=5`,
    { token },
  );
  const top = p.status === 200 ? AdminPrioritiesResponse.parse(p.body).items : [];
  const total = LEVELS.reduce((a, k) => a + s.segments_by_level[k], 0);
  const demo = s.has_demo_data;
  const base = `/r/${regionCode}`;
  return (
    <>
      {total === 0 && s.reports.received_7d === 0 ? (
        <p data-testid="overview-empty">{t('admin.overview.empty')}</p>
      ) : null}
      <section aria-labelledby="levels-h" className="card">
        <h2 id="levels-h">{t('admin.overview.levels')}</h2>
        <ul data-testid="overview-levels" className="level-line">
          {LEVELS.map((k) => (
            <li key={k} className="level-stop">
              <span
                aria-hidden="true"
                className="level-ball"
                style={{ '--ball': LEVEL_COLOR[k] } as CSSProperties}
              />
              <span>
                {t('admin.overview.level_count', {
                  level: label(`admin.priorities.level.${k}`),
                  n: s.segments_by_level[k],
                })}
              </span>
              <Demo on={demo} />
            </li>
          ))}
        </ul>
        <p style={{ margin: 0, color: 'var(--color-ink-600)' }}>
          {s.coverage.verified_passable_ratio === null
            ? t('admin.overview.coverage_none')
            : t('admin.overview.coverage', {
                pct: Math.round(s.coverage.verified_passable_ratio * 100),
              })}
        </p>
      </section>
      <ul className="stat-grid">
        <Tile
          testId="kpi-received"
          title={t('admin.overview.kpi.received_7d')}
          n={s.reports.received_7d}
          href={`${base}/reports?sort=created_at_desc`}
          demo={demo}
        />
        <Tile
          testId="kpi-review"
          title={t('admin.overview.kpi.needs_review')}
          n={s.reports.needs_human_review}
          href={`${base}/reports`}
          demo={demo}
        />
        <Tile
          testId="kpi-inspection"
          title={t('admin.overview.kpi.inspection_pending')}
          n={s.issues.inspection_pending}
          href={`${base}/issues`}
          demo={demo}
        />
        <Tile
          testId="kpi-recheck"
          title={t('admin.overview.kpi.recheck_due')}
          n={s.issues.recheck_due_14d}
          href={`${base}/actions`}
          demo={demo}
        />
      </ul>
      <section aria-labelledby="top5-h" className="card">
        <h2 id="top5-h">{t('admin.overview.top5')}</h2>
        <ol data-testid="overview-top5" className="rank-list">
          {top.map((i) => (
            <li key={i.segment_id}>
              {i.name ?? i.segment_id}:{' '}
              {t('admin.priorities.score', {
                score: i.score,
                level: label(`admin.priorities.level.${i.vulnerability_level}`),
              })}
              <Demo on={i.is_demo} />
            </li>
          ))}
        </ol>
        <Link href={`${base}/priorities`}>{t('admin.overview.top5_more')}</Link>
      </section>
    </>
  );
}

async function Content({ params }: { params: PageProps<'/r/[regionCode]'>['params'] }) {
  const { regionCode } = await params;
  return (
    <>
      <h1 style={{ margin: 0 }}>{t('admin.overview.title', { region: regionCode })}</h1>
      <Overview regionCode={regionCode} />
    </>
  );
}

export default function RegionOverview({ params }: PageProps<'/r/[regionCode]'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}
