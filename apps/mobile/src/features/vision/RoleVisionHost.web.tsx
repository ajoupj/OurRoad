import { useEffect } from 'react';
import type { ApiClient } from '../../api/client.ts';
import type { RoleSession } from './role-session.ts';

export function RoleVisionHost(props: {
  roles: readonly string[];
  onSession: (
    session: RoleSession | null,
    params: Record<string, Record<string, number | undefined>>,
  ) => void;
  client?: ApiClient;
}) {
  const { onSession } = props;
  useEffect(() => {
    onSession(null, {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
