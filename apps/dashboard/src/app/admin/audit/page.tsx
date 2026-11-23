import { AdminAuditResponse } from '@modu/contracts';
import { isCopyKey, t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../lib/admin-api.ts';

function actionLabel(action: string): string {
  const key = `admin.audit.action.${action}`;
  return isCopyKey(key) ? t(key) : action;
}

async function Logs({ cursor }: { cursor: string | undefined }) {
  const token = await sessionToken();
  const r = await apiCall(
    `/v1/admin/audit-logs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    {
      token,
    },
  );
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('admin.login.failed')}</p>;
  const page = AdminAuditResponse.parse(r.body);
  if (page.items.length === 0) return <p>{t('admin.audit.empty')}</p>;
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('admin.audit.at')}</th>
            <th scope="col">{t('admin.audit.actor')}</th>
            <th scope="col">{t('admin.audit.action')}</th>
            <th scope="col">{t('admin.audit.target')}</th>
            <th scope="col">{t('admin.audit.summary')}</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((e, i) => (
            <tr key={`${e.at}-${i}`}>
              <td>{e.at}</td>
              <td>
                {e.actor
                  ? `${e.actor.user_id} (${t(`admin.role.${e.actor.role}` as CopyKey)})`
                  : t('admin.audit.unknown_actor')}
              </td>
              <td>{actionLabel(e.action)}</td>
              <td>{`${e.target_type} ${e.target_id}`}</td>
              <td>
                <code>{JSON.stringify(e.summary)}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {page.next_cursor ? (
        <Link href={`/admin/audit?cursor=${encodeURIComponent(page.next_cursor)}`}>
          {t('admin.audit.more')}
        </Link>
      ) : null}
    </>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: PageProps<'/admin/audit'>['searchParams'];
}) {
  const sp = await searchParams;
  return <Logs cursor={typeof sp.cursor === 'string' ? sp.cursor : undefined} />;
}

export default function AuditPage({ searchParams }: PageProps<'/admin/audit'>) {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1 style={{ margin: 0 }}>{t('admin.audit.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
