import { t } from '@modu/copy';

const SHOWN_ROUTE_NUMBERS = 3;

export function busRouteNumberQuery(query: string): string | undefined {
  return /^(?:버스\s*)?([A-Za-z]*\d[A-Za-z0-9-]*)(?:\s*번)?(?:\s*버스)?$/
    .exec(query.normalize('NFKC').trim())?.[1]
    ?.toUpperCase();
}

export function servingRouteSummary(routes?: readonly string[]): string {
  if (!routes?.length) return '';
  const numbers = routes.slice(0, SHOWN_ROUTE_NUMBERS).join(', ');
  const remaining = routes.length - SHOWN_ROUTE_NUMBERS;
  return remaining > 0
    ? t('bus.home.serving_more', { numbers, n: remaining })
    : t('bus.home.serving_summary', { numbers });
}
