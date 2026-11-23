export const ROAD_ADDRESS_FIELDS = [
  'mgmtNo',
  'legalDongCode',
  'sido',
  'sigungu',
  'eupmyeondong',
  'ri',
  'mountain',
  'jibunMain',
  'jibunSub',
  'roadCode',
  'roadName',
  'underground',
  'buildingMain',
  'buildingSub',
  'adminDongCode',
  'adminDongName',
  'zip',
  'prevRoadAddress',
  'effectiveDate',
  'apartment',
  'moveReason',
  'ledgerBuildingName',
  'sigunguBuildingName',
  'note',
] as const;

export type RoadAddress = Record<(typeof ROAD_ADDRESS_FIELDS)[number], string>;

export function parseRoadAddressLine(line: string): RoadAddress | null {
  const parts = line.replace(/\r$/, '').split('|');
  if (parts.length < ROAD_ADDRESS_FIELDS.length) return null;
  const rec = Object.fromEntries(
    ROAD_ADDRESS_FIELDS.map((k, i) => [k, (parts[i] ?? '').trim()]),
  ) as RoadAddress;
  if (!/^\d{20,30}$/.test(rec.mgmtNo) || !rec.roadName || !/^\d+$/.test(rec.buildingMain))
    return null;
  return rec;
}

const num = (s: string) => (s === '' ? 0 : Number(s));

function buildingNo(a: Pick<RoadAddress, 'underground' | 'buildingMain' | 'buildingSub'>): string {
  const sub = num(a.buildingSub);
  return `${a.underground === '1' ? '지하 ' : ''}${num(a.buildingMain)}${sub > 0 ? `-${sub}` : ''}`;
}

export function buildingName(a: RoadAddress): string {
  return a.sigunguBuildingName || a.ledgerBuildingName;
}

export function formatRoadAddress(a: RoadAddress): string {
  const head = [a.sido, a.sigungu, a.roadName, buildingNo(a)].filter(Boolean).join(' ');
  const ref: string[] = [];
  if (a.eupmyeondong && !/[읍면]$/.test(a.eupmyeondong)) ref.push(a.eupmyeondong);
  if (a.apartment === '1' && buildingName(a)) ref.push(buildingName(a));
  return ref.length > 0 ? `${head} (${ref.join(', ')})` : head;
}

export function formatJibunAddress(a: RoadAddress): string {
  const sub = num(a.jibunSub);
  const lot = `${a.mountain === '1' ? '산 ' : ''}${num(a.jibunMain)}${sub > 0 ? `-${sub}` : ''}`;
  return [a.sido, a.sigungu, a.eupmyeondong, a.ri, lot].filter(Boolean).join(' ');
}

export function lookupKey(
  a: Pick<RoadAddress, 'sigungu' | 'roadName' | 'underground' | 'buildingMain' | 'buildingSub'>,
): string {
  return [
    a.sigungu.replace(/\s+/g, ''),
    a.roadName,
    a.underground === '1' ? '1' : '0',
    num(a.buildingMain),
    num(a.buildingSub),
  ].join('|');
}

const SIDO_ABBR = new Set([
  '서울',
  '부산',
  '대구',
  '인천',
  '광주',
  '대전',
  '울산',
  '세종',
  '경기',
  '강원',
  '충북',
  '충남',
  '전북',
  '전남',
  '경북',
  '경남',
  '제주',
]);
const isSido = (t: string) =>
  SIDO_ABBR.has(t) || /(특별시|광역시|특별자치시|특별자치도|통합특별시|도)$/.test(t);

const ROAD_NO =
  /([가-힣A-Za-z0-9·.]+?(?:로|길)(?:\d+(?:번)?길)?)\s*(지하\s*)?(\d+)(?:\s*-\s*(\d+))?(?=$|[\s,(])/;

export function addressTextKey(text: string): string | null {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = ROAD_NO.exec(t);
  if (!m) return null;
  const before = t.slice(0, m.index).trim().split(' ').filter(Boolean);
  const sigungu = before.filter((w, i) => !(i === 0 && isSido(w)) && /[시군구]$/.test(w)).join('');
  return [sigungu, m[1]!, m[2] ? '1' : '0', Number(m[3]), m[4] ? Number(m[4]) : 0].join('|');
}

export const INDEX_COLUMNS = [
  'mgmt_no',
  'road_address',
  'jibun_address',
  'building_name',
  'zip',
  'legal_dong_code',
  'admin_dong_code',
  'admin_dong_name',
  'road_code',
  'underground',
  'building_main',
  'building_sub',
  'apartment',
  'effective_date',
  'lookup_key',
] as const;

const tsv = (v: string) => v.replace(/[\t\r\n]+/g, ' ');

export function indexRow(a: RoadAddress): string {
  return [
    a.mgmtNo,
    formatRoadAddress(a),
    formatJibunAddress(a),
    buildingName(a),
    a.zip,
    a.legalDongCode,
    a.adminDongCode,
    a.adminDongName,
    a.roadCode,
    a.underground || '0',
    String(num(a.buildingMain)),
    String(num(a.buildingSub)),
    a.apartment || '0',
    a.effectiveDate,
    lookupKey(a),
  ]
    .map(tsv)
    .join('\t');
}
