import { t } from '@modu/copy';

const SHOWN_ROUTE_NUMBERS = 3;

export function servingRouteSummary(routes?: readonly string[]): string {
  if (!routes?.length) return '';
  const numbers = routes.slice(0, SHOWN_ROUTE_NUMBERS).join(', ');
  const remaining = routes.length - SHOWN_ROUTE_NUMBERS;
  return remaining > 0
    ? t('bus.home.serving_more', { numbers, n: remaining })
    : t('bus.home.serving_summary', { numbers });
}
