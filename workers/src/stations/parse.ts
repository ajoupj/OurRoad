import { isoDate } from '../facilities/normalize.ts';

export interface StationStd {
  key: string;
  name: string;
  lines: string[];
  lat: number;
  lng: number;
  observedAt: string | null;
}

export interface StationElevator {
  line: string | null;
  exit_no: string | null;
  location: string;
  floor_from: string | null;
  floor_to: string | null;
}

export interface StationTransfer {
  from: string;
  to: string;
  steps: string[];
}

export function stationKey(name: string): string {
  return name
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .replace(/역$/, '');
}

const LINE_BY_STD: Record<string, string> = {
  경부선: '1호선',
  분당선: '수인분당선',
  수인선: '수인분당선',
  수인분당선: '수인분당선',
};
const LINE_BY_KRIC: Record<string, string> = {
  '1': '1호선',
  K1: '수인분당선',
  D1: '신분당선',
};
const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);

export function parseStationStd(records: Record<string, string>[]): StationStd[] {
  const byKey = new Map<string, StationStd>();
  for (const r of records) {
    const raw = (r['역사명'] ?? '').trim();
    const lat = Number(r['역위도']);
    const lng = Number(r['역경도']);
    if (!raw || !(lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132)) continue;
    const key = stationKey(raw);
    if (!key) continue;
    const line = LINE_BY_STD[(r['노선명'] ?? '').trim()] ?? clip(r['노선명'] ?? '', 20);
    const prev = byKey.get(key);
    if (prev) {
      if (line && !prev.lines.includes(line)) prev.lines.push(line);
      continue;
    }
    byKey.set(key, {
      key,
      name: `${key}역`,
      lines: line ? [line] : [],
      lat,
      lng,
      observedAt: isoDate(r['데이터기준일자']),
    });
  }
  return [...byKey.values()];
}

const floor = (ground: unknown, n: unknown) =>
  typeof n === 'number' && Number.isFinite(n)
    ? `${typeof ground === 'string' && ground ? `${ground} ` : ''}${n}층`
    : null;

export function parseKricElevators(text: string): {
  byKey: Map<string, StationElevator[]>;
  fetched: string | null;
} {
  const v = JSON.parse(text) as {
    fetched?: string;
    stations?: {
      station?: string;
      lnCd?: string;
      resultCode?: string;
      rows?: Record<string, unknown>[] | null;
    }[];
  };
  const byKey = new Map<string, StationElevator[]>();
  for (const s of v.stations ?? []) {
    if (s.resultCode !== '00' || !s.station) continue;
    const key = stationKey(s.station);
    const list = byKey.get(key) ?? [];
    for (const row of s.rows ?? []) {
      const loc = typeof row.dtlLoc === 'string' ? clip(row.dtlLoc, 120) : '';
      if (!loc) continue;
      const lnCd = typeof row.lnCd === 'string' ? row.lnCd : (s.lnCd ?? '');
      const exit =
        typeof row.exitNo === 'string' && row.exitNo.trim() ? clip(row.exitNo, 20) : null;
      const e: StationElevator = {
        line: LINE_BY_KRIC[lnCd] ?? null,
        exit_no: exit,
        location: loc,
        floor_from: floor(row.grndDvNmFr, row.runStinFlorFr),
        floor_to: floor(row.grndDvNmTo, row.runStinFlorTo),
      };
      if (!list.some((x) => JSON.stringify(x) === JSON.stringify(e))) list.push(e);
    }
    if (list.length > 0) byKey.set(key, list.slice(0, 30));
  }
  return { byKey, fetched: isoDate(v.fetched) };
}

export function parseTransfers(records: Record<string, string>[]): Map<string, StationTransfer[]> {
  const byKey = new Map<string, StationTransfer[]>();
  let cur: { key: string; from: string; to: string; steps: string[] } | null = null;
  const flush = () => {
    if (!cur || cur.steps.length === 0 || !cur.from || !cur.to) return;
    const list = byKey.get(cur.key) ?? [];
    const t: StationTransfer = { from: cur.from, to: cur.to, steps: cur.steps.slice(0, 20) };
    if (!list.some((x) => JSON.stringify(x) === JSON.stringify(t))) list.push(t);
    byKey.set(cur.key, list.slice(0, 30));
  };
  for (const r of records) {
    const key = stationKey(r['역명'] ?? '');
    const order = Number((r['환승이동순서'] ?? '').trim());
    const step = clip((r['이동내용상세'] ?? '').replace(/^\s*\d+\)\s*/, ''), 120);
    const label = clip(r['환승이동내용'] ?? '', 60);
    if (!key || !step) continue;
    if (order === 1 || !cur || cur.key !== key) {
      flush();
      cur = { key, from: label, to: '', steps: [] };
    }
    cur.steps.push(step);
    if (label && cur.steps.length > 1) cur.to = label;
  }
  flush();
  return byKey;
}
