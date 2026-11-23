import { t } from '@modu/copy';
import { KakaoMap } from '../../components/map/KakaoMap.tsx';

export default function MapPage() {
  return (
    <main style={{ padding: 'var(--space-6)', display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('map.title')}</h1>
      <p style={{ margin: 0, color: 'var(--color-ink-600)' }}>{t('dashboard.map.preparing')}</p>
      <KakaoMap />
    </main>
  );
}
