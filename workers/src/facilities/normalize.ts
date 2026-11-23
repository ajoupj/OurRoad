import { createHash } from 'node:crypto';
import { FacilityType } from '@modu/contracts';

export type Presence = 'PRESENT' | 'ABSENT';

export interface NormalizedFacility {
  sourceRef: string;
  type: FacilityType;
  name: string;
  lat: number;
  lng: number;
  entrance: { lat: number; lng: number } | null;
  accessibility: {
    ramp?: Presence;
    elevator?: Presence;
    accessible_toilet?: Presence;
    entrance_kerb_cm?: number;
    operating_period?: { start: string | null; end: string | null };
    opening_hours?: string;
  };
  observedAt: string;
  verifiedAt: string | null;
  sourceType: 'PUBLIC_DATA' | 'FIELD_SURVEY' | 'INSPECTION' | 'OSM';
}

export type RejectReason =
  | 'no-coordinates'
  | 'bad-coordinates'
  | 'unknown-type'
  | 'no-name'
  | 'no-date'
  | 'bad-value'
  | 'no-detail'
  | 'excluded-type';

export interface RowError {
  row: number;
  reason: RejectReason;
  column?: string;
}

export interface NormalizeResult {
  rows: NormalizedFacility[];
  errors: RowError[];
  duplicates: number;
}

export const FACILITY_PROFILES = [
  'facility-v1',
  'public-toilet',
  'cooling-shelter',
  'disabled-facility',
  'urban-park',
  'wheelchair-charger',
] as const;
export type FacilityProfile = (typeof FACILITY_PROFILES)[number];

export function decodeText(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'cp949' } {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ''), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('euc-kr').decode(bytes), encoding: 'cp949' };
  }
}

export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) out.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) out.push(row);
  return out;
}

const HANGUL = /[가-힣]/;
const CODE_HEADER = /^[A-Z][A-Z0-9_]*$/;

export function stripLabelRow(table: string[][]): { table: string[][]; labelRow: boolean } {
  const [header, second] = table;
  if (!header || !second || header.length < 3) return { table, labelRow: false };
  const names = header.map((h) => h.trim());
  if (!names.every((h) => CODE_HEADER.test(h))) return { table, labelRow: false };
  const cells = names.map((_, i) => (second[i] ?? '').trim());
  const each = cells.every(
    (c, i) => c !== '' && !Number.isFinite(Number(c)) && (HANGUL.test(c) || c === names[i]),
  );
  const hangul = cells.filter((c) => HANGUL.test(c)).length;
  const isLabel = each && hangul * 2 >= cells.length;
  return isLabel
    ? { table: [header, ...table.slice(2)], labelRow: true }
    : { table, labelRow: false };
}

export function toRecords(table: string[][]): Record<string, string>[] {
  const [header, ...rest] = table;
  if (!header) return [];
  const names = header.map((h) => h.trim());
  return rest.map((cells) => Object.fromEntries(names.map((n, i) => [n, (cells[i] ?? '').trim()])));
}

export function jsonRecords(text: string): Record<string, string>[] {
  const raw = JSON.parse(text) as unknown;
  const pick = (x: unknown): unknown[] | null => {
    if (Array.isArray(x)) return x;
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      for (const k of ['body', 'items', 'item', 'data', 'response']) {
        const found = o[k] === undefined ? null : pick(o[k]);
        if (found) return found;
      }
    }
    return null;
  };
  const list = pick(raw) ?? [];
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((o) =>
      Object.fromEntries(
        Object.entries(o).map(([k, v]) => [
          k.trim(),
          v === null || v === undefined ? '' : String(v).trim(),
        ]),
      ),
    );
}

export const TEMPLATE_COLUMNS = [
  'source_id',
  'type',
  'name',
  'lat',
  'lng',
  'entrance_lat',
  'entrance_lng',
  'ramp',
  'elevator',
  'accessible_toilet',
  'entrance_kerb_cm',
  'operating_start',
  'operating_end',
  'opening_hours',
  'observed_at',
  'verified_at',
  'source_type',
] as const;

function coord(latRaw: string | undefined, lngRaw: string | undefined) {
  if (!latRaw || !lngRaw) return { kind: 'none' as const };
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { kind: 'bad' as const };
  if (lat === 0 && lng === 0) return { kind: 'none' as const };
  if (lat < 33 || lat > 39 || lng < 124 || lng > 132) return { kind: 'bad' as const };
  return { kind: 'ok' as const, lat, lng };
}

export function isoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})/.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)
    return null;
  return dt.toISOString().slice(0, 10);
}

const first = (r: Record<string, string>, names: readonly string[]) => {
  for (const n of names) {
    const v = r[n];
    if (v !== undefined && v !== '') return v;
  }
  return undefined;
};

const shortHash = (parts: (string | number)[]) =>
  createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);

const TYPE_ALIASES: Record<string, FacilityType> = {
  경사로: 'RAMP',
  엘리베이터: 'ELEVATOR',
  승강기: 'ELEVATOR',
  '장애인 출입구': 'ACCESSIBLE_ENTRANCE',
  장애인출입구: 'ACCESSIBLE_ENTRANCE',
  주출입구: 'ACCESSIBLE_ENTRANCE',
  '장애인 화장실': 'TOILET_ACCESSIBLE',
  장애인화장실: 'TOILET_ACCESSIBLE',
  공중화장실: 'TOILET_PUBLIC',
  화장실: 'TOILET_PUBLIC',
  무더위쉼터: 'SHELTER',
  쉼터: 'SHELTER',
  휴식시설: 'REST_AREA',
  쉼터벤치: 'REST_AREA',
  '전동휠체어 급속충전기': 'WHEELCHAIR_CHARGER',
  휠체어충전기: 'WHEELCHAIR_CHARGER',
};

export function facilityType(raw: string | undefined): FacilityType | null {
  if (!raw) return null;
  const v = raw.trim();
  const up = v.toUpperCase();
  if (FacilityType.safeParse(up).success && up !== 'OTHER') return up as FacilityType;
  return TYPE_ALIASES[v] ?? TYPE_ALIASES[v.replace(/\s+/g, '')] ?? null;
}

function presence(raw: string | undefined): Presence | undefined | 'bad' {
  if (raw === undefined || raw === '') return undefined;
  const v = raw.trim().toUpperCase();
  if (['Y', 'YES', '있음', '1', 'TRUE', 'O'].includes(v)) return 'PRESENT';
  if (['N', 'NO', '없음', '0', 'FALSE', 'X'].includes(v)) return 'ABSENT';
  return 'bad';
}

export function openingText(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const v = raw.replace(/\s+/g, ' ').trim();
  if (/^[\s:~-]*$/.test(v)) return undefined;
  return v.slice(0, 100);
}

export function hhmm(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d{1,2}):?(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 24 || mi > 59 || (h === 24 && mi > 0)) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

interface Ctx {
  row: number;
  defaultObservedAt: string | null;
}
type RowOut = NormalizedFacility | RowError;

function fromTemplate(r: Record<string, string>, ctx: Ctx): RowOut {
  const err = (reason: RejectReason, column?: string): RowError => ({
    row: ctx.row,
    reason,
    ...(column ? { column } : {}),
  });
  const type = facilityType(r.type);
  if (!type) return err('unknown-type', 'type');
  if (!r.name) return err('no-name', 'name');
  const c = coord(r.lat, r.lng);
  if (c.kind === 'none') return err('no-coordinates', 'lat');
  if (c.kind === 'bad') return err('bad-coordinates', 'lat');
  const e = coord(r.entrance_lat, r.entrance_lng);
  if (e.kind === 'bad') return err('bad-coordinates', 'entrance_lat');
  const observedAt = isoDate(r.observed_at) ?? ctx.defaultObservedAt;
  if (!observedAt) return err('no-date', 'observed_at');
  const verifiedAt = r.verified_at ? isoDate(r.verified_at) : null;
  if (r.verified_at && !verifiedAt) return err('bad-value', 'verified_at');
  const accessibility: NormalizedFacility['accessibility'] = {};
  for (const k of ['ramp', 'elevator', 'accessible_toilet'] as const) {
    const p = presence(r[k]);
    if (p === 'bad') return err('bad-value', k);
    if (p) accessibility[k] = p;
  }
  if (r.entrance_kerb_cm) {
    const cm = Number(r.entrance_kerb_cm);
    if (!Number.isFinite(cm) || cm < 0 || cm > 50) return err('bad-value', 'entrance_kerb_cm');
    accessibility.entrance_kerb_cm = cm;
  }
  if (r.operating_start || r.operating_end) {
    const start = r.operating_start ? isoDate(r.operating_start) : null;
    const end = r.operating_end ? isoDate(r.operating_end) : null;
    if ((r.operating_start && !start) || (r.operating_end && !end))
      return err('bad-value', 'operating_start');
    accessibility.operating_period = { start, end };
  }
  if (r.opening_hours) accessibility.opening_hours = r.opening_hours.slice(0, 100);
  const st = (r.source_type || 'PUBLIC_DATA').toUpperCase();
  if (!['PUBLIC_DATA', 'FIELD_SURVEY', 'INSPECTION', 'OSM'].includes(st))
    return err('bad-value', 'source_type');
  const id = r.source_id || shortHash([type, r.name, c.lat.toFixed(6), c.lng.toFixed(6)]);
  return {
    sourceRef: `facility-v1:${id}`,
    type,
    name: r.name.slice(0, 120),
    lat: c.lat,
    lng: c.lng,
    entrance: e.kind === 'ok' ? { lat: e.lat, lng: e.lng } : null,
    accessibility,
    observedAt,
    verifiedAt,
    sourceType: st as NormalizedFacility['sourceType'],
  };
}

const TOILET_COLS = {
  name: ['화장실명'],
  lat: ['WGS84위도', '위도'],
  lng: ['WGS84경도', '경도'],
  date: ['데이터기준일자', '기준일자'],
  male: ['남성용-장애인용대변기수', '남성용 장애인용 대변기수', '남성용장애인용대변기수'],
  female: ['여성용-장애인용대변기수', '여성용 장애인용 대변기수', '여성용장애인용대변기수'],
  road: ['소재지도로명주소'],
  lot: ['소재지지번주소'],
  hours: ['개방시간', '개방시간상세'],
};

function fromPublicToilet(r: Record<string, string>, ctx: Ctx): RowOut {
  const err = (reason: RejectReason, column?: string): RowError => ({
    row: ctx.row,
    reason,
    ...(column ? { column } : {}),
  });
  const name = first(r, TOILET_COLS.name);
  if (!name) return err('no-name', '화장실명');
  const c = coord(first(r, TOILET_COLS.lat), first(r, TOILET_COLS.lng));
  if (c.kind === 'none') return err('no-coordinates', 'WGS84위도');
  if (c.kind === 'bad') return err('bad-coordinates', 'WGS84위도');
  const observedAt = isoDate(first(r, TOILET_COLS.date)) ?? ctx.defaultObservedAt;
  if (!observedAt) return err('no-date', '데이터기준일자');
  const counts = [first(r, TOILET_COLS.male), first(r, TOILET_COLS.female)];
  const known = counts.filter((x): x is string => x !== undefined);
  if (known.some((x) => !/^\d+$/.test(x))) return err('bad-value', '남성용-장애인용대변기수');
  const total = known.reduce((s, x) => s + Number(x), 0);
  const accessible = known.length > 0 && total > 0;
  const accessibility: NormalizedFacility['accessibility'] =
    known.length === 0 ? {} : { accessible_toilet: accessible ? 'PRESENT' : 'ABSENT' };
  const hours = openingText(first(r, TOILET_COLS.hours));
  if (hours) accessibility.opening_hours = hours;
  const addr = first(r, TOILET_COLS.road) ?? first(r, TOILET_COLS.lot) ?? '';
  return {
    sourceRef: `public-toilet:${shortHash([name, addr, c.lat.toFixed(6), c.lng.toFixed(6)])}`,
    type: accessible ? 'TOILET_ACCESSIBLE' : 'TOILET_PUBLIC',
    name: name.slice(0, 120),
    lat: c.lat,
    lng: c.lng,
    entrance: null,
    accessibility,
    observedAt,
    verifiedAt: null,
    sourceType: 'PUBLIC_DATA',
  };
}

const SHELTER_COLS = {
  id: ['RSTR_FCLTY_NO', '쉼터코드', '쉼터시설번호', '시설번호', 'source_id'],
  name: ['RSTR_NM', '쉼터명칭', '쉼터명', '시설명'],
  lat: ['LA', 'LAT', '위도'],
  lng: ['LO', 'LOT', '경도'],
  start: ['OPER_BGNG_YMD', 'USE_BGNG_YMD', '운영시작일', '운영시작일자'],
  end: ['OPER_END_YMD', 'USE_END_YMD', '운영종료일', '운영종료일자'],
  date: ['DATA_STDR_DE', 'MDFCN_YMD', 'MODF_TIME', '데이터기준일자', '기준일자', '수정시간'],
  weekdayBegin: ['WKDAY_OPER_BEGIN_TIME', '평일운영시작시간'],
  weekdayEnd: ['WKDAY_OPER_END_TIME', '평일운영종료시간'],
  weekendBegin: ['WKEND_HDAY_OPER_BEGIN_TIME', '주말휴일운영시작시간'],
  weekendEnd: ['WKEND_HDAY_OPER_END_TIME', '주말휴일운영종료시간'],
  weekendOpen: ['CHCK_MATTER_WKEND_HDAY_OPN_AT', '점검사항주말휴일개방여부'],
  nightOpen: ['CHCK_MATTER_NIGHT_OPN_AT', '점검사항야간개방여부'],
};

export function shelterHours(r: Record<string, string>): string | undefined {
  const span = (b: string[], e: string[]) => {
    const s = hhmm(first(r, b));
    const t = hhmm(first(r, e));
    return s || t ? `${s ?? ''}~${t ?? ''}` : null;
  };
  const parts: string[] = [];
  const weekday = span(SHELTER_COLS.weekdayBegin, SHELTER_COLS.weekdayEnd);
  if (weekday) parts.push(`평일 ${weekday}`);
  const weekend = span(SHELTER_COLS.weekendBegin, SHELTER_COLS.weekendEnd);
  const weekendOpen = presence(first(r, SHELTER_COLS.weekendOpen));
  if (weekend) parts.push(`주말·휴일 ${weekend}`);
  else if (weekendOpen === 'PRESENT') parts.push('주말·휴일 개방');
  else if (weekendOpen === 'ABSENT') parts.push('주말·휴일 미개방');
  if (presence(first(r, SHELTER_COLS.nightOpen)) === 'PRESENT') parts.push('야간 개방');
  return parts.length > 0 ? parts.join(' · ').slice(0, 100) : undefined;
}

function fromCoolingShelter(r: Record<string, string>, ctx: Ctx): RowOut {
  const err = (reason: RejectReason, column?: string): RowError => ({
    row: ctx.row,
    reason,
    ...(column ? { column } : {}),
  });
  const name = first(r, SHELTER_COLS.name);
  if (!name) return err('no-name', '쉼터명칭');
  const c = coord(first(r, SHELTER_COLS.lat), first(r, SHELTER_COLS.lng));
  if (c.kind === 'none') return err('no-coordinates', '위도');
  if (c.kind === 'bad') return err('bad-coordinates', '위도');
  const observedAt = isoDate(first(r, SHELTER_COLS.date)) ?? ctx.defaultObservedAt;
  if (!observedAt) return err('no-date', '데이터기준일자');
  const startRaw = first(r, SHELTER_COLS.start);
  const endRaw = first(r, SHELTER_COLS.end);
  const start = startRaw ? isoDate(startRaw) : null;
  const end = endRaw ? isoDate(endRaw) : null;
  if ((startRaw && !start) || (endRaw && !end)) return err('bad-value', '운영시작일');
  const id = first(r, SHELTER_COLS.id) ?? shortHash([name, c.lat.toFixed(6), c.lng.toFixed(6)]);
  const accessibility: NormalizedFacility['accessibility'] =
    start || end ? { operating_period: { start, end } } : {};
  const hours = shelterHours(r);
  if (hours) accessibility.opening_hours = hours;
  return {
    sourceRef: `cooling-shelter:${id}`,
    type: 'SHELTER',
    name: name.slice(0, 120),
    lat: c.lat,
    lng: c.lng,
    entrance: null,
    accessibility,
    observedAt,
    verifiedAt: null,
    sourceType: 'PUBLIC_DATA',
  };
}

const DISABLED_FACILITY_EXCLUDED = new Set([
  '다세대주택',
  '연립주택',
  '아파트',
  '단독주택',
  '다가구주택',
  '다중주택',
  '기숙사',
]);

export function disabledFacilityLoadable(r: Record<string, string>): boolean {
  return (
    coord(r.faclLat, r.faclLng).kind === 'ok' &&
    !DISABLED_FACILITY_EXCLUDED.has((r.faclTyCd ?? '').trim())
  );
}

export function evalItems(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((x) => x.replace(/\s+/g, ''))
      .filter(Boolean),
  );
}

function fromDisabledFacility(r: Record<string, string>, ctx: Ctx): RowOut {
  const err = (reason: RejectReason, column?: string): RowError => ({
    row: ctx.row,
    reason,
    ...(column ? { column } : {}),
  });
  const name = r.faclNm;
  if (!name) return err('no-name', 'faclNm');
  const c = coord(r.faclLat, r.faclLng);
  if (c.kind === 'none') return err('no-coordinates', 'faclLat');
  if (c.kind === 'bad') return err('bad-coordinates', 'faclLat');
  if (DISABLED_FACILITY_EXCLUDED.has((r.faclTyCd ?? '').trim()))
    return err('excluded-type', 'faclTyCd');
  const items = evalItems(r.evalInfo);
  if (items.size === 0) return err('no-detail', 'evalInfo');
  const has = (...needles: string[]) =>
    [...items].some((it) => needles.some((n) => it.includes(n)));
  const toilet = has('장애인사용가능화장실', '장애인화장실', '장애인용화장실');
  const elevator = has('승강기', '엘리베이터');
  const ramp = has('경사로');
  const entrance = has('주출입구높이차이제거');
  const type: FacilityType | null =
    r.faclTyCd === '공중화장실' && toilet
      ? 'TOILET_ACCESSIBLE'
      : entrance
        ? 'ACCESSIBLE_ENTRANCE'
        : elevator
          ? 'ELEVATOR'
          : toilet
            ? 'TOILET_ACCESSIBLE'
            : null;
  if (!type) return err('unknown-type', 'evalInfo');
  const observedAt = ctx.defaultObservedAt;
  if (!observedAt) return err('no-date', 'observed_at');
  const accessibility: NormalizedFacility['accessibility'] = {};
  if (ramp) accessibility.ramp = 'PRESENT';
  if (elevator) accessibility.elevator = 'PRESENT';
  if (toilet) accessibility.accessible_toilet = 'PRESENT';
  const id = r.wfcltId || shortHash([name, c.lat.toFixed(6), c.lng.toFixed(6)]);
  return {
    sourceRef: `disabled-facility:${id}`,
    type,
    name: name.slice(0, 120),
    lat: c.lat,
    lng: c.lng,
    entrance: null,
    accessibility,
    observedAt,
    verifiedAt: null,
    sourceType: 'PUBLIC_DATA',
  };
}

function fromUrbanPark(r: Record<string, string>, ctx: Ctx): RowOut {
  const err = (reason: RejectReason, column?: string): RowError => ({
    row: ctx.row,
    reason,
    ...(column ? { column } : {}),
  });
  const base = r['공원명'];
  if (!base) return err('no-name', '공원명');
  const c = coord(r['위도'], r['경도']);
  if (c.kind === 'none') return err('no-coordinates', '위도');
  if (c.kind === 'bad') return err('bad-coordinates', '위도');
  const observedAt = isoDate(r['데이터기준일자']) ?? ctx.defaultObservedAt;
  if (!observedAt) return err('no-date', '데이터기준일자');
  const kind = (r['공원구분'] ?? '').trim();
  const name = kind && !base.includes('공원') ? `${base} ${kind}` : base;
  const id = r['관리번호'] || shortHash([base, c.lat.toFixed(6), c.lng.toFixed(6)]);
  return {
    sourceRef: `urban-park:${id}`,
    type: 'REST_AREA',
    name: name.slice(0, 120),
    lat: c.lat,
    lng: c.lng,
    entrance: null,
    accessibility: {},
    observedAt,
    verifiedAt: null,
    sourceType: 'PUBLIC_DATA',
  };
}

export function chargerHours(r: Record<string, string>): string | undefined {
  const days = [
    ['평일', '평일운영시작시각', '평일운영종료시각'],
    ['토', '토요일운영시작시각', '토요일운영종료시각'],
    ['공휴일', '공휴일운영시작시각', '공휴일운영종료시각'],
  ] as const;
  const spans = days.map(([label, b, e]) => {
    const s = hhmm(r[b]);
    const t = hhmm(r[e]);
    if (!s || !t || (s === '00:00' && t === '00:00')) return null;
    return { label, s, t, allDay: s === '00:00' && (t === '23:59' || t === '24:00') };
  });
  if (spans.every((x) => x?.allDay)) return '24시간';
  const parts = spans
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .map((x) => `${x.label} ${x.allDay ? '24시간' : `${x.s}~${x.t}`}`);
  return parts.length > 0 ? parts.join(' · ').slice(0, 100) : undefined;
}

function fromWheelchairCharger(r: Record<string, string>, ctx: Ctx): RowOut {
  const err = (reason: RejectReason, column?: string): RowError => ({
    row: ctx.row,
    reason,
    ...(column ? { column } : {}),
  });
  const base = (r['시설명'] ?? '').trim();
  if (!base) return err('no-name', '시설명');
  const c = coord(r['위도'], r['경도']);
  if (c.kind === 'none') return err('no-coordinates', '위도');
  if (c.kind === 'bad') return err('bad-coordinates', '위도');
  const observedAt = isoDate(r['데이터기준일자']) ?? ctx.defaultObservedAt;
  if (!observedAt) return err('no-date', '데이터기준일자');
  const place = (r['설치장소설명'] ?? '').replace(/\s+/g, ' ').trim();
  const name = place && !base.includes(place) ? `${base} ${place}` : base;
  const hours = chargerHours(r);
  return {
    sourceRef: `wheelchair-charger:${shortHash([base, place, c.lat.toFixed(6), c.lng.toFixed(6)])}`,
    type: 'WHEELCHAIR_CHARGER',
    name: name.slice(0, 120),
    lat: c.lat,
    lng: c.lng,
    entrance: null,
    accessibility: hours ? { opening_hours: hours } : {},
    observedAt,
    verifiedAt: null,
    sourceType: 'PUBLIC_DATA',
  };
}

const PROFILE_FN: Record<FacilityProfile, (r: Record<string, string>, ctx: Ctx) => RowOut> = {
  'facility-v1': fromTemplate,
  'public-toilet': fromPublicToilet,
  'cooling-shelter': fromCoolingShelter,
  'disabled-facility': fromDisabledFacility,
  'urban-park': fromUrbanPark,
  'wheelchair-charger': fromWheelchairCharger,
};

export function normalizeRecords(
  profile: FacilityProfile,
  records: Record<string, string>[],
  opts: { defaultObservedAt?: string | null; firstRow?: number } = {},
): NormalizeResult {
  const fn = PROFILE_FN[profile];
  const rows: NormalizedFacility[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  const firstRow = opts.firstRow ?? 2;
  records.forEach((r, i) => {
    const out = fn(r, { row: i + firstRow, defaultObservedAt: opts.defaultObservedAt ?? null });
    if ('reason' in out) {
      errors.push(out);
      return;
    }
    if (seen.has(out.sourceRef)) {
      duplicates += 1;
      return;
    }
    seen.add(out.sourceRef);
    rows.push(out);
  });
  return { rows, errors, duplicates };
}

export function checksum(regionCode: string, profile: FacilityProfile, rows: NormalizedFacility[]) {
  const sorted = [...rows].sort((a, b) => a.sourceRef.localeCompare(b.sourceRef));
  return createHash('sha256')
    .update(JSON.stringify([regionCode, profile, sorted]))
    .digest('hex');
}
