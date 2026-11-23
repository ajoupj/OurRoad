import { AdminInviteResponse } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { Suspense } from 'react';
import { AuthHero } from '../../../components/AuthHero.tsx';
import { apiCall } from '../../../lib/admin-api.ts';
import { AcceptForm } from './AcceptForm.tsx';

async function Invite({ params }: { params: PageProps<'/invite/[token]'>['params'] }) {
  const { token } = await params;
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const r = valid ? await apiCall(`/v1/admin/invites/${token}`) : null;
  if (!r || r.status !== 200) return <p role="alert">{t('admin.invite.invalid')}</p>;
  const inv = AdminInviteResponse.parse(r.body);
  return (
    <>
      <p style={{ margin: 0 }}>
        {t('admin.invite.for', {
          name: inv.name,
          role: t(`admin.role.${inv.role}` as CopyKey),
          org: inv.organization_name,
        })}
      </p>
      {inv.totp ? (
        <section style={{ display: 'grid', gap: 'var(--space-2)' }}>
          <p style={{ margin: 0 }}>{t('admin.invite.totp_help')}</p>
          <p style={{ margin: 0 }}>
            {t('admin.invite.totp_key')}: <code>{inv.totp.secret}</code>
          </p>
          <a href={inv.totp.otpauth_uri}>{t('admin.invite.totp_link')}</a>
        </section>
      ) : null}
      <AcceptForm token={token} needTotp={inv.totp !== null} />
    </>
  );
}

export default function InvitePage({ params }: PageProps<'/invite/[token]'>) {
  return (
    <main className="auth-wrap auth-split">
      <AuthHero />
      <div className="auth-card">
        <h1 style={{ margin: 0 }}>{t('admin.invite.title')}</h1>
        <Suspense fallback={<p>{t('admin.loading')}</p>}>
          <Invite params={params} />
        </Suspense>
      </div>
    </main>
  );
}
