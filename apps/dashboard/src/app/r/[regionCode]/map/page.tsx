import {
  AdminEnvLayerResponse,
  AdminPlacesResponse,
  AdminReportPointsResponse,
  AdminSegmentsResponse,
} from '@modu/contracts';
import { t } from '@modu/copy';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { VulnMap, type MapLayers } from './VulnMap.tsx';

async function layer<T>(
  path: string,
  token: string | null,
  parse: (b: unknown) => T,
): Promise<T | 'denied' | null> {
  const r = await apiCall(path, { token });
  if (r.status === 403) return 'denied';
  return r.status === 200 ? parse(r.body) : null;
}

async function Content({ params }: { params: PageProps<'/r/[regionCode]/map'>['params'] }) {
  const { regionCode } = await params;
  const token = await sessionToken();
  const base = `/v1/admin/regions/${encodeURIComponent(regionCode)}`;
  const r = await apiCall(`${base}/segments`, { token });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status === 422) return <p role="alert">{t('admin.map.too_large')}</p>;
  if (r.status !== 200) return <p role="alert">{t('error.not_found')}</p>;
  const [reports, facilities, stops, lst, ndvi, dem] = await Promise.all([
    layer(`${base}/report-points`, token, (b) => AdminReportPointsResponse.parse(b)),
    layer(`${base}/places?kind=FACILITY`, token, (b) => AdminPlacesResponse.parse(b)),
    layer(`${base}/places?kind=BUS_STOP`, token, (b) => AdminPlacesResponse.parse(b)),
    layer(`${base}/env-layers?metric=LST`, token, (b) => AdminEnvLayerResponse.parse(b)),
    layer(`${base}/env-layers?metric=NDVI`, token, (b) => AdminEnvLayerResponse.parse(b)),
    layer(`${base}/env-layers?metric=DEM_SLOPE`, token, (b) => AdminEnvLayerResponse.parse(b)),
  ]);
  const layers: MapLayers = {
    reports,
    facilities,
    stops,
    env: { LST: lst, NDVI: ndvi, DEM_SLOPE: dem },
  };
  return (
    <VulnMap regionCode={regionCode} data={AdminSegmentsResponse.parse(r.body)} layers={layers} />
  );
}

export default function MapPage({ params }: PageProps<'/r/[regionCode]/map'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.map.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}
