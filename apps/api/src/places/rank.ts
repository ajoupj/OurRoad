import type { LatLng, ProviderPlace } from './provider.ts';
import { distanceM } from './providers/mock.ts';

export const OFFICE_SUFFIX_SWAPS: readonly (readonly [string, string])[] = [
  ['경찰서', '경찰청'],
  ['경찰청', '경찰서'],
  ['소방서', '소방본부'],
  ['소방본부', '소방서'],
  ['교육지원청', '교육청'],
  ['교육청', '교육지원청'],
];

export const NAME_SIMILAR_MIN = 0.75;

export const norm = (s: string): string => s.normalize('NFC').replace(/\s+/g, '').toLowerCase();

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < s.length; i += 1) out.push(s.slice(i, i + 2));
  return out;
}

export function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const x = bigrams(a);
  const y = bigrams(b);
  const left = [...y];
  let same = 0;
  for (const g of x) {
    const k = left.indexOf(g);
    if (k >= 0) {
      same += 1;
      left.splice(k, 1);
    }
  }
  return (2 * same) / (x.length + y.length);
}

export function nameTier(name: string, query: string): 0 | 1 | 2 | 3 | 4 {
  const n = norm(name);
  const k = norm(query);
  if (!k) return 0;
  if (n === k) return 4;
  if (n.startsWith(k)) return 3;
  if (n.includes(k)) return 2;
  return dice(n, k) >= NAME_SIMILAR_MIN ? 1 : 0;
}

export function isOfKind(p: ProviderPlace, query: string): boolean {
  const k = norm(query);
  if (!k) return false;
  const segs = (p.categoryPath ?? '').split('>').map(norm);
  if (segs.includes(k)) return true;
  if (norm(p.name).endsWith(k)) return true;
  return p.name.trim().startsWith(`${query.trim()} `);
}

export function isKindQuery(query: string, items: readonly ProviderPlace[]): boolean {
  if (items.length < 2) return false;
  const k = norm(query);
  if (items.some((p) => norm(p.name) === k)) return false;
  const kind = items.filter((p) => isOfKind(p, query)).length;
  return kind * 2 >= items.length;
}

export function retryQuery(query: string): string | null {
  const k = query.trim();
  for (const [from, to] of OFFICE_SUFFIX_SWAPS) {
    if (k.endsWith(from) && k.length > from.length) return `${k.slice(0, -from.length)}${to}`;
  }
  return null;
}

function stableSort<T>(xs: readonly T[], cmp: (a: T, b: T) => number): T[] {
  return xs
    .map((x, i) => ({ x, i }))
    .sort((a, b) => cmp(a.x, b.x) || a.i - b.i)
    .map((e) => e.x);
}

export type SearchIntent = 'KIND' | 'NAME';

export function rankPlaces(
  query: string,
  items: readonly ProviderPlace[],
  bias: LatLng | undefined,
): { intent: SearchIntent; items: ProviderPlace[] } {
  if (isKindQuery(query, items)) {
    const d = (p: ProviderPlace) => (bias ? distanceM(bias, p) : 0);
    return {
      intent: 'KIND',
      items: stableSort(
        items,
        (a, b) => Number(isOfKind(b, query)) - Number(isOfKind(a, query)) || d(a) - d(b),
      ),
    };
  }
  return {
    intent: 'NAME',
    items: stableSort(
      items,
      (a, b) => Number(nameTier(b.name, query) === 4) - Number(nameTier(a.name, query) === 4),
    ),
  };
}

export const hasNameMatch = (query: string, items: readonly ProviderPlace[]): boolean =>
  items.some((p) => nameTier(p.name, query) > 0);

export function mergeRetry(
  retry: string,
  first: readonly ProviderPlace[],
  second: readonly ProviderPlace[],
): ProviderPlace[] {
  const hits = stableSort(
    second.filter((p) => nameTier(p.name, retry) > 0),
    (a, b) => nameTier(b.name, retry) - nameTier(a.name, retry),
  );
  const seen = new Set(hits.map((p) => p.id));
  return [...hits, ...first.filter((p) => !seen.has(p.id))];
}
