export const BUS_READ = { consecutive: 2, maxArrivalMin: 1 } as const;

const standardizeDigits = (text: string) => text.normalize('NFKC').replace(/[‐-―−]/g, '-');

export function busNumbersIn(text: string): string[] {
  const norm = standardizeDigits(text);
  const out = new Set<string>();
  for (const m of norm.matchAll(/(?<![\d-])(\d{1,4})(?:\s*-\s*(\d{1,2}))?(?![\d])/g)) {
    out.add(m[2] ? `${m[1]}-${m[2]}` : m[1]!);
  }
  return [...out];
}

const normRoute = (r: string) => standardizeDigits(r).replace(/\s+/g, '').replace(/번$/, '');

export type BusNumberMatcher = {
  feed(numbers: readonly string[], arrivalMin: number | null): boolean;
  readonly streak: number;
};

export function createBusNumberMatcher(routeNo: string, c = BUS_READ): BusNumberMatcher {
  const target = busNumbersIn(routeNo)[0] ?? normRoute(routeNo);
  let streak = 0;
  return {
    feed(numbers, arrivalMin) {
      const hit = numbers.map(normRoute).includes(target);
      streak = hit ? streak + 1 : 0;
      return streak >= c.consecutive && arrivalMin !== null && arrivalMin <= c.maxArrivalMin;
    },
    get streak() {
      return streak;
    },
  };
}
