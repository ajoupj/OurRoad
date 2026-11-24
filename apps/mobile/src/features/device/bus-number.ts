export const BUS_READ = { consecutive: 2, maxArrivalMin: 1 } as const;

const standardizeDigits = (text: string) => text.normalize('NFKC').replace(/[‐-―−]/g, '-');

export function busNumbersIn(text: string): string[] {
  const norm = standardizeDigits(text);
  const out = new Set<string>();
  for (const m of norm.matchAll(/(?<![a-z\d-])([a-z]?\d{1,4})(?:\s*-\s*(\d{1,2}))?(?![a-z\d])/gi)) {
    out.add(normRoute(m[0]));
  }
  return [...out];
}

const normRoute = (r: string) =>
  standardizeDigits(r).replace(/\s+/g, '').replace(/번$/, '').toUpperCase();

export interface BusPhotoReader {
  detectsBusRegion: boolean;
  read(photoUri: string): Promise<string[]>;
  dispose?(): void;
}

export async function readConfirmedBusPhotoRoutes(reader: BusPhotoReader, uri: string) {
  return reader.detectsBusRegion ? reader.read(uri) : [];
}

export type BusNumberMatcher = {
  feed(numbers: readonly string[], arrivalMin: number | null): boolean;
  readonly streak: number;
};

export function createBusNumberMatcher(routeNo: string, c = BUS_READ): BusNumberMatcher {
  const target = normRoute(routeNo);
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
