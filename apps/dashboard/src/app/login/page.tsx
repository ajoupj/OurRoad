import { t } from '@modu/copy';
import { Suspense } from 'react';
import { AuthHero } from '../../components/AuthHero.tsx';
import { LoginForm } from './LoginForm.tsx';

export default function LoginPage() {
  return (
    <main className="auth-wrap auth-split">
      <AuthHero />
      <div className="auth-card">
        <div>
          <h1 style={{ margin: 0 }}>{t('admin.login.title')}</h1>
        </div>
        <Suspense fallback={<p>{t('admin.loading')}</p>}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
