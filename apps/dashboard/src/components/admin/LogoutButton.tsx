'use client';

import { t } from '@modu/copy';
import { useRouter } from 'next/navigation';

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={async () => {
        await fetch('/api/session', { method: 'DELETE' }).catch(() => undefined);
        router.replace('/login');
        router.refresh();
      }}
    >
      {t('admin.logout')}
    </button>
  );
}
