import { t } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { getMe } from '../../lib/admin-api.ts';

async function Summary() {
  const me = await getMe();
  if (!me) return null;
  return (
    <>
      <ul style={{ margin: 0, paddingLeft: 'var(--space-5)' }}>
        {me.regions.map((r) => (
          <li key={r}>
            <Link href={`/r/${r}`}>{t('admin.home.open_region', { region: r })}</Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function AdminHome() {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-3)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.home.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Summary />
      </Suspense>
    </main>
  );
}
