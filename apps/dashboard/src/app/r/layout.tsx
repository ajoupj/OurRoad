import { t } from '@modu/copy';
import { Suspense } from 'react';
import { AdminShell } from '../../components/admin/AdminShell.tsx';

export default function RegionLayout({ children }: LayoutProps<'/r'>) {
  return (
    <Suspense fallback={<p>{t('admin.loading')}</p>}>
      <AdminShell next="/admin">{children}</AdminShell>
    </Suspense>
  );
}
