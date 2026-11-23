import { AdminHeatResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { HeatView } from './HeatView.tsx';

async function Content({ params }: { params: PageProps<'/r/[regionCode]/heat'>['params'] }) {
  const { regionCode } = await params;
  const token = await sessionToken();
  const r = await apiCall(`/v1/admin/regions/${encodeURIComponent(regionCode)}/heat-priorities`, {
    token,
  });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  return <HeatView regionCode={regionCode} data={AdminHeatResponse.parse(r.body)} />;
}

export default function HeatPage({ params }: PageProps<'/r/[regionCode]/heat'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.heat.title')}</h1>
      <p style={{ margin: 0 }}>{t('admin.heat.lead')}</p>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}
