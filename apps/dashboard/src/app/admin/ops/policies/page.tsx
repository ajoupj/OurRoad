import { OpsPoliciesResponse } from '@modu/contracts';
import { t } from '@modu/copy';
import { Suspense } from 'react';
import { apiCall, sessionToken } from '../../../../lib/admin-api.ts';
import { PolicyForm } from './PolicyForm.tsx';

async function Content() {
  const token = await sessionToken();
  const r = await apiCall('/v1/ops/policies', { token });
  if (r.status === 403) return <p role="alert">{t('admin.forbidden')}</p>;
  if (r.status !== 200) return <p role="alert">{t('admin.login.failed')}</p>;
  const body = OpsPoliciesResponse.parse(r.body);
  return (
    <>
      <p>{t('admin.policies.note')}</p>
      <h2>{t('admin.policies.new')}</h2>
      {body.active ? (
        <PolicyForm version={body.active.version} values={body.active.values} />
      ) : (
        <p role="alert">{t('admin.policies.none')}</p>
      )}
      <h2>{t('admin.policies.versions')}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('admin.policies.version')}</th>
            <th scope="col">{t('admin.policies.reason')}</th>
            <th scope="col">{t('admin.policies.by')}</th>
            <th scope="col">{t('admin.policies.created')}</th>
          </tr>
        </thead>
        <tbody>
          {body.versions.map((v) => (
            <tr key={v.version}>
              <td>
                {v.version}
                {v.is_active ? <strong>{` ${t('admin.policies.active')}`}</strong> : null}
              </td>
              <td>{v.reason}</td>
              <td>{v.created_by ?? '—'}</td>
              <td>{v.created_at}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function PoliciesPage() {
  return (
    <main style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <h1>{t('admin.policies.title')}</h1>
      <Suspense fallback={<p>{t('admin.loading')}</p>}>
        <Content />
      </Suspense>
    </main>
  );
}
