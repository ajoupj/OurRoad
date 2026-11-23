import { AdminSurveyResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { SurveyView } from './SurveyView.tsx';

async function Content({ params }: { params: PageProps<'/r/[regionCode]/survey'>['params'] }) {
  const { regionCode } = await params;
  const token = await sessionToken();
  const r = await apiCall(`/v1/admin/regions/${encodeURIComponent(regionCode)}/survey-priorities`, {
    token,
  });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  return <SurveyView regionCode={regionCode} data={AdminSurveyResponse.parse(r.body)} />;
}

export default function SurveyPage({ params }: PageProps<'/r/[regionCode]/survey'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.survey.title')}</h1>
      <p style={{ margin: 0 }}>{t('admin.survey.lead')}</p>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}
