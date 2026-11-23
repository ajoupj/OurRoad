import { t } from '@modu/copy';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { getMe } from '../lib/admin-api.ts';
import { homePath } from '../lib/next-path.ts';

async function Go(): Promise<null> {
  const me = await getMe();
  redirect(me ? homePath(me.regions) : '/login');
}

export default function Home() {
  return (
    <main className="auth-wrap">
      <h1 style={{ margin: 0 }}>{t('dashboard.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Go />
      </Suspense>
    </main>
  );
}
