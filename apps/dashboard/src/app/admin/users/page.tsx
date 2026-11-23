import { AdminUsersResponse, type AdminRole } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, getMe, sessionToken } from '../../../lib/admin-api.ts';
import { InviteForm } from './InviteForm.tsx';
import { UserActions } from './UserActions.tsx';

const ALL_ROLES: AdminRole[] = [
  'OPERATOR',
  'MUNI_ADMIN',
  'MUNI_OFFICER',
  'FIELD_SURVEYOR',
  'MUNI_VIEWER',
];

function status(u: AdminUsersResponse['items'][number]): string {
  if (u.pending_invite) return t('admin.users.pending');
  if (!u.is_active) return t('admin.users.inactive');
  if (u.locked) return t('admin.users.locked');
  return t('admin.users.active');
}

async function Users({ cursor }: { cursor: string | undefined }) {
  const token = await sessionToken();
  const me = await getMe(token);
  if (!me) return null;
  const r = await apiCall(
    `/v1/admin/users${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    {
      token,
    },
  );
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('admin.login.failed')}</p>;
  const list = AdminUsersResponse.parse(r.body);
  const roles = me.role === 'OPERATOR' ? ALL_ROLES : ALL_ROLES.filter((x) => x !== 'OPERATOR');
  return (
    <>
      <section aria-labelledby="invite-h" style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <h2 id="invite-h" style={{ margin: 0 }}>
          {t('admin.users.invite_title')}
        </h2>
        <InviteForm roles={roles} organizationId={me.organization.id} />
      </section>
      {list.items.length === 0 ? (
        <p>{t('admin.users.empty')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('admin.users.name')}</th>
              <th scope="col">{t('admin.users.email')}</th>
              <th scope="col">{t('admin.users.role')}</th>
              <th scope="col">{t('admin.users.organization')}</th>
              <th scope="col">{t('admin.users.status')}</th>
              <th scope="col">{t('admin.users.last_login')}</th>
              <th scope="col">{t('admin.users.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((u) => (
              <tr key={u.user_id}>
                <th scope="row">{u.name}</th>
                <td>{u.email}</td>
                <td>{t(`admin.role.${u.role}` as CopyKey)}</td>
                <td>{u.organization.name}</td>
                <td>{status(u)}</td>
                <td>{u.last_login_at ?? t('admin.users.never')}</td>
                <td>
                  <UserActions user={u} roles={roles} self={u.user_id === me.user_id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.next_cursor ? (
        <Link href={`/admin/users?cursor=${encodeURIComponent(list.next_cursor)}`}>
          {t('admin.users.more')}
        </Link>
      ) : null}
    </>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: PageProps<'/admin/users'>['searchParams'];
}) {
  const sp = await searchParams;
  const cursor = typeof sp.cursor === 'string' ? sp.cursor : undefined;
  return <Users cursor={cursor} />;
}

export default function UsersPage({ searchParams }: PageProps<'/admin/users'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.users.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
