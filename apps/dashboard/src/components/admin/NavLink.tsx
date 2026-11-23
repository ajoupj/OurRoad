'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NavIcon, type NavIconName } from './NavIcon.tsx';

export function NavLink({
  href,
  icon,
  label,
  exact = false,
}: {
  href: string;
  icon: NavIconName;
  label: string;
  exact?: boolean;
}) {
  const path = usePathname();
  const current = exact ? path === href : path === href || path.startsWith(`${href}/`);
  return (
    <Link href={href} className="nav-link" aria-current={current ? 'page' : undefined}>
      <NavIcon name={icon} />
      {label}
    </Link>
  );
}
