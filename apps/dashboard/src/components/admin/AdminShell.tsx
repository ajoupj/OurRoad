import { t, type CopyKey } from '@modu/copy';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getMe } from '../../lib/admin-api.ts';
import { BrandMark } from '../BrandMark.tsx';
import { LogoutButton } from './LogoutButton.tsx';
import { NavLink } from './NavLink.tsx';

const MANAGES = new Set(['OPERATOR', 'MUNI_ADMIN']);
const SEES_REPORTS = new Set(['OPERATOR', 'MUNI_ADMIN', 'MUNI_OFFICER', 'MUNI_VIEWER']);

export async function AdminShell({ children, next }: { children: ReactNode; next: string }) {
  const me = await getMe();
  if (!me) redirect(`/login?next=${encodeURIComponent(next)}`);
  const role = t(`admin.role.${me.role}` as CopyKey);
  const region = me.regions[0];
  return (
    <div className="shell">
      <a className="skip-link" href="#content">
        {t('admin.skip_to_content')}
      </a>
      <aside className="shell-side">
        <Link href="/" className="brand">
          <BrandMark />
          {t('dashboard.title')}
        </Link>
        <nav aria-label={t('admin.nav.label')}>
          {region ? (
            <div className="nav-group">
              <p className="nav-group-title">{t('admin.nav.group.region')}</p>
              <ul className="nav-list">
                <li>
                  <NavLink
                    href={`/r/${region}`}
                    icon="overview"
                    label={t('admin.nav.overview')}
                    exact
                  />
                </li>
                <li>
                  <NavLink href={`/r/${region}/map`} icon="map" label={t('admin.nav.map')} />
                </li>
                {SEES_REPORTS.has(me.role) ? (
                  <li>
                    <NavLink
                      href={`/r/${region}/reports`}
                      icon="reports"
                      label={t('admin.nav.reports')}
                    />
                  </li>
                ) : null}
                <li>
                  <NavLink
                    href={`/r/${region}/issues`}
                    icon="issues"
                    label={t('admin.nav.issues')}
                  />
                </li>
                <li>
                  <NavLink
                    href={`/r/${region}/actions`}
                    icon="actions"
                    label={t('admin.nav.actions')}
                  />
                </li>
                <li>
                  <NavLink
                    href={`/r/${region}/priorities`}
                    icon="priorities"
                    label={t('admin.nav.priorities')}
                  />
                </li>
                <li>
                  <NavLink
                    href={`/r/${region}/survey`}
                    icon="survey"
                    label={t('admin.nav.survey')}
                  />
                </li>
                <li>
                  <NavLink href={`/r/${region}/heat`} icon="heat" label={t('admin.nav.heat')} />
                </li>
              </ul>
            </div>
          ) : null}
          <div className="nav-group">
            <p className="nav-group-title">{t('admin.nav.group.manage')}</p>
            <ul className="nav-list">
              <li>
                <NavLink href="/admin" icon="home" label={t('admin.nav.home')} exact />
              </li>
              {region ? null : (
                <li>
                  <NavLink href="/map" icon="map" label={t('admin.nav.map')} />
                </li>
              )}
              {MANAGES.has(me.role) ? (
                <>
                  <li>
                    <NavLink href="/admin/users" icon="users" label={t('admin.nav.users')} />
                  </li>
                  <li>
                    <NavLink href="/admin/audit" icon="audit" label={t('admin.nav.audit')} />
                  </li>
                </>
              ) : null}
              {me.role === 'OPERATOR' ? (
                <>
                  <li>
                    <NavLink href="/admin/ops" icon="ops" label={t('admin.nav.ops')} exact />
                  </li>
                  <li>
                    <NavLink
                      href="/admin/ops/policies"
                      icon="policies"
                      label={t('admin.nav.policies')}
                    />
                  </li>
                </>
              ) : null}
            </ul>
          </div>
        </nav>
      </aside>
      <div className="shell-body">
        <header className="shell-top">
          {region ? (
            <span className="shell-context">{t('admin.shell.region', { region })}</span>
          ) : (
            <span />
          )}
          <div className="shell-user">
            <span>
              {t('admin.home.signed_in', { name: me.name, role, org: me.organization.name })}
            </span>
            <LogoutButton />
          </div>
        </header>
        <div id="content" className="shell-content" tabIndex={-1}>
          {children}
        </div>
      </div>
    </div>
  );
}
