import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [cmd, ...rest] = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const opt = (n, d) => {
  const i = rest.indexOf(`--${n}`);
  return i >= 0 ? rest[i + 1] : d;
};
const positional = rest.filter(
  (a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')),
);
const UA = { 'User-Agent': 'Mozilla/5.0 (modu-road data fetch)' };
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const save = (file, data) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchRetry(url, init = {}, tries = 3) {
  for (let a = 1; ; a++) {
    try {
      const r = await fetch(url, {
        ...init,
        headers: { ...UA, ...init.headers },
        signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (a >= tries) throw e;
      await sleep(2000 * a);
    }
  }
}
const csvEsc = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const need = (name) => {
  const v = process.env[name];
  if (!v) {
    process.stderr.write(`${name}이(가) .env에 없습니다.\n`);
    process.exit(2);
  }
  return v;
};

async function std(pk, file, match) {
  const H = {
    Referer: `https://www.data.go.kr/data/${pk}/standard.do`,
    Accept: 'application/json',
  };
  const head = await (
    await fetchRetry(`https://www.data.go.kr/download/columList.json?pk=${pk}&ext=CSV`, {
      headers: H,
    })
  ).json();
  const kr = head.columList.map((c) => c.columNm);
  const en = head.columList.map((c) => c.columCode);
  const cols = ['시군구명', '소재지도로명주소', '소재지지번주소', '관리기관명', '제공기관명']
    .map((k) => kr.indexOf(k))
    .filter((i) => i >= 0);
  const rows = [];
  let read = 0;
  for (let p = 1; p < 1000; p++) {
    const q = new URLSearchParams();
    for (const c of head.tableVO.colNmList) q.append('colNmList', c);
    q.set('totalCount', String(Math.max(head.totalCount, p * 10000)));
    q.set('svcTableNm', head.tableVO.svcTableNm);
    q.set('perPage', '10000');
    q.set('page', String(p));
    const data = await (
      await fetchRetry(`https://www.data.go.kr/download/standard.json?publicDataPk=${pk}&${q}`, {
        headers: H,
      })
    ).json();
    if (!Array.isArray(data) || data.length === 0) break;
    for (const r of data) {
      read++;
      const vals = en.map((k) => r[k] ?? '');
      if (match && !cols.some((i) => String(vals[i]).includes(match))) continue;
      rows.push(vals.map(csvEsc).join(','));
    }
    if (data.length < 10000) break;
  }
  save(file, `\uFEFF${kr.map(csvEsc).join(',')}\n${rows.join('\n')}\n`);
  return { pk, name: head.fileName, national_rows: read, kept: rows.length };
}

const xmlItems = (xml) =>
  [...xml.matchAll(/<servList>([\s\S]*?)<\/servList>/g)].map((m) =>
    Object.fromEntries(
      [...m[1].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((x) => [x[1], x[2].trim()]),
    ),
  );
const xmlError = (t) =>
  /<errMsg>([^<]+)<\/errMsg>/.exec(t)?.[1] ?? /<returnAuthMsg>([^<]+)</.exec(t)?.[1] ?? null;

async function disabledFacility() {
  const key = need('DISABLED_FACILITY_SERVICE_KEY');
  const base =
    process.env.DISABLED_FACILITY_API_URL ??
    'https://apis.data.go.kr/B554287/DisabledPersonConvenientFacility';
  const sido = opt('sido', '경기도');
  const sgg = opt('sigungu', '수원시');
  const dir = opt('out-dir', 'data/raw/disabled-facility/suwon');
  const maxEval = Number(opt('max-eval', 'Infinity'));
  let calls = 0;
  const call = async (op, params) => {
    calls++;
    try {
      const r = await fetch(
        `${base}/${op}?${new URLSearchParams({ serviceKey: key, ...params })}`,
        {
          headers: UA,
          signal: AbortSignal.timeout(30000),
        },
      );
      const t = await r.text();
      const error = xmlError(t) ?? (r.ok ? null : `HTTP ${r.status}`);
      return error ? { error } : { xml: t };
    } catch (error) {
      return { error: error instanceof Error ? error.name : 'request-failed' };
    }
  };
  const listFile = join(dir, 'list.json');
  let list = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : null;
  if (!list) {
    list = [];
    for (let page = 1; ; page++) {
      const r = await call('getDisConvFaclList', {
        pageNo: String(page),
        numOfRows: '1000',
        siDoNm: sido,
        cggNm: sgg,
      });
      if (r.error) return out({ status: 'FAILED', step: 'list', error: r.error, calls });
      const its = xmlItems(r.xml);
      list.push(...its);
      const total = Number(/<totalCount>(\d+)</.exec(r.xml)?.[1] ?? 0);
      if (its.length === 0 || list.length >= total) break;
    }
    save(listFile, JSON.stringify(list));
  }
  const evalFile = join(dir, 'eval.json');
  const evals = existsSync(evalFile) ? JSON.parse(readFileSync(evalFile, 'utf8')) : {};
  const ids = [...new Set(list.map((x) => x.wfcltId).filter(Boolean))];
  const { disabledFacilityLoadable } = await import('../../../workers/src/facilities/normalize.ts');
  const loadable = new Set(list.filter(disabledFacilityLoadable).map((x) => x.wfcltId));
  const fetched = (id) => Object.hasOwn(evals, id) && Array.isArray(evals[id]);
  const pending = ids.filter((id) => !fetched(id));
  const todo = [
    ...pending.filter((id) => loadable.has(id)),
    ...pending.filter((id) => !loadable.has(id)),
  ].slice(0, maxEval);
  let stopped = null;
  const worker = async () => {
    while (todo.length > 0 && !stopped) {
      const id = todo.shift();
      const r = await call('getFacInfoOpenApiJpEvalInfoList', { wfcltId: id });
      if (r.error) {
        if (/LIMITED|EXCEED/i.test(r.error)) stopped = r.error;
        continue;
      }
      evals[id] = xmlItems(r.xml).map((x) => ({ faclNm: x.faclNm, evalInfo: x.evalInfo }));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  save(evalFile, JSON.stringify(evals));
  const remaining = ids.filter((id) => !fetched(id));
  const remainingLoadable = remaining.filter((id) => loadable.has(id)).length;
  out({
    status: stopped || remainingLoadable > 0 ? 'PARTIAL' : 'SUCCEEDED',
    facilities: list.length,
    with_coords: list.filter((x) => Number(x.faclLat) > 0).length,
    buildings: ids.length,
    evaluated: ids.length - remaining.length,
    remaining: remaining.length,
    remaining_loadable: remainingLoadable,
    stopped,
    calls,
  });
}

async function accidentZone() {
  const city = opt('city', 'suwon');
  if (city !== 'suwon' && city !== 'jinju')
    throw new Error('사고다발지역 조회는 --city suwon 또는 --city jinju를 사용하세요.');
  const area = {
    suwon: { province: '41', districts: '111,113,115,117' },
    jinju: { province: '48', districts: '170' },
  }[city];
  const key = need('ACCIDENT_ZONE_SERVICE_KEY');
  const kinds = {
    oldman: `${process.env.ACCIDENT_ZONE_OLDMAN_API_URL ?? 'https://apis.data.go.kr/B552061/frequentzoneOldman'}/getRestFrequentzoneOldman`,
    child: `${process.env.ACCIDENT_ZONE_CHILD_API_URL ?? 'https://apis.data.go.kr/B552061/frequentzoneChild'}/getRestFrequentzoneChild`,
  };
  const gus = opt('gu', area.districts).split(',');
  const from = Number(opt('from', '2019'));
  const to = Number(opt('to', '2025'));
  const file = opt(
    'out',
    `data/raw/accident-zone/${city}/frequentzone_oldman_child_${from}-${to}.json`,
  );
  const res = {};
  const counts = {};
  const errors = [];
  let calls = 0;
  for (const [kind, url] of Object.entries(kinds)) {
    res[kind] = [];
    for (let y = from; y <= to; y++)
      for (const g of gus) {
        calls++;
        const q = new URLSearchParams({
          serviceKey: key,
          searchYearCd: String(y),
          siDo: area.province,
          guGun: g,
          type: 'json',
          numOfRows: '100',
          pageNo: '1',
        });
        const t = await (await fetchRetry(`${url}?${q}`)).text();
        let j;
        try {
          j = JSON.parse(t);
        } catch {
          errors.push(`${kind}:${y}:${g}:${xmlError(t) ?? 'not-json'}`);
          continue;
        }
        if (j.resultCode !== '00' && j.resultCode !== '03') {
          errors.push(`${kind}:${y}:${g}:${j.resultCode}`);
          continue;
        }
        for (const it of j.items?.item ?? []) res[kind].push({ ...it, search_year: y });
        counts[kind] = (counts[kind] ?? 0) + (j.items?.item ?? []).length;
      }
  }
  save(file, JSON.stringify(res));
  out({
    status: errors.length ? 'PARTIAL' : 'SUCCEEDED',
    calls,
    counts,
    errors: errors.slice(0, 10),
  });
}

const SUWON_STATIONS =
  '1:P153:성균관대,1:P154:화서,1:P155:수원,1:P156:세류,K1:K237:기흥,K1:K238:상갈,K1:K239:청명,K1:K240:영통,K1:K241:망포,' +
  'K1:K242:매탄권선,K1:K243:수원시청,K1:K244:매교,K1:K245:수원,K1:K246:고색,K1:K247:오목천';
async function stationElevator() {
  const key = need('STATION_ELEVATOR_SERVICE_KEY');
  const list = opt('stations', SUWON_STATIONS)
    .split(',')
    .map((s) => s.split(':'));
  const file = opt('out', 'data/raw/rail-station/suwon/kric_station_elevator.json');
  const stations = [];
  for (const [lnCd, stinCd, name] of list) {
    const q = new URLSearchParams({
      serviceKey: key,
      format: 'json',
      railOprIsttCd: 'KR',
      lnCd,
      stinCd,
    });
    const j = await (
      await fetchRetry(`https://openapi.kric.go.kr/openapi/convenientInfo/stationElevator?${q}`)
    ).json();
    stations.push({
      lnCd,
      stinCd,
      station: name ?? null,
      resultCode: j.header?.resultCode,
      rows: j.body ?? [],
    });
  }
  save(
    file,
    JSON.stringify({
      source: '철도산업정보센터 개방 API convenientInfo/stationElevator(KR=한국철도공사)',
      fetched: new Date().toISOString().slice(0, 10),
      stations,
    }),
  );
  out({
    status: 'SUCCEEDED',
    stations: stations.length,
    elevators: stations.reduce((s, x) => s + x.rows.length, 0),
    no_data: stations.filter((x) => x.rows.length === 0).map((x) => x.stinCd),
  });
}

async function busStops() {
  const dir = opt('out-dir', 'data/raw/bus');
  const cityCode = opt('city-code');
  if (cityCode !== undefined && !/^\d{5}$/.test(cityCode))
    throw new Error('도시코드는 숫자 5자리로 입력하세요.');
  const [w, s, e, n] = opt('bbox', '126.92,37.20,127.10,37.37').split(',').map(Number);
  const pk = '15067528';
  const page = await (await fetchRetry(`https://www.data.go.kr/data/${pk}/fileData.do`)).text();
  const detail = /fn_fileDataDown\('\d+', '([^']+)'/.exec(page)?.[1];
  if (!detail) return out({ status: 'FAILED', error: 'detail-pk-not-found' });
  const meta = await (
    await fetchRetry('https://www.data.go.kr/tcs/dss/selectFileDataDownload.do', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `https://www.data.go.kr/data/${pk}/fileData.do`,
      },
      body: new URLSearchParams({
        publicDataDetailPk: detail,
        publicDataPk: pk,
        atchFileId: '',
        fileDetailSn: '1',
        publicDataTyCode: 'PR0051',
      }),
    })
  ).json();
  if (!meta.status) return out({ status: 'FAILED', error: 'download-meta' });
  const ver = (/(\d{8})/.exec(meta.dataSetFileDetailInfo?.dataNm ?? '') ?? [])[1] ?? 'latest';
  const buf = Buffer.from(
    await (
      await fetchRetry(
        `https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${meta.atchFileId}&fileDetailSn=${meta.fileDetailSn}`,
        {
          headers: { Referer: `https://www.data.go.kr/data/${pk}/fileData.do` },
        },
      )
    ).arrayBuffer(),
  );
  save(join(dir, `national_bus_stops_${ver}.csv`), buf);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('euc-kr').decode(buf);
  }
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter(Boolean);
  const header = lines[0];
  const cell = (l) =>
    [...l.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) =>
      m[1].replace(/^"|"$/g, '').replace(/""/g, '"'),
    );
  const hi = cell(header);
  const [ilat, ilng] = [hi.indexOf('위도'), hi.indexOf('경도')];
  const icity = hi.indexOf('도시코드');
  if (cityCode && icity < 0) throw new Error('정류장 파일에 도시코드 열이 없어요.');
  const kept = lines.slice(1).filter((l) => {
    const c = cell(l);
    if (cityCode) return c[icity]?.trim() === cityCode;
    const lat = Number(c[ilat]);
    const lng = Number(c[ilng]);
    return lng >= w && lng <= e && lat >= s && lat <= n;
  });
  save(
    join(dir, `${cityCode ?? 'bbox'}_bus_stops_${ver}.csv`),
    `\uFEFF${header}\n${kept.join('\n')}\n`,
  );
  out({
    status: 'SUCCEEDED',
    version: ver,
    national: lines.length - 1,
    ...(cityCode ? { city_code: cityCode, in_city: kept.length } : { in_bbox: kept.length }),
    gbis_ids: kept.filter((l) => l.startsWith('GGB')).length,
  });
}

async function coolingShelter() {
  const key = need('SAFETYDATA_SERVICE_KEY');
  const base = (process.env.SAFETYDATA_BASE_URL ?? 'https://www.safetydata.go.kr').replace(
    /\/+$/,
    '',
  );
  const dir = opt('out-dir', 'data/raw/safetydata/cooling-shelter');
  const [w, s, e, n] = opt('bbox', '126.92,37.20,127.10,37.37').split(',').map(Number);
  const arcdPrefix = opt('arcd-prefix', '4111');
  const addrMatch = opt('match', '수원시');
  const perPage = 1000;
  const rows = [];
  let total = null;
  for (let pageNo = 1; pageNo <= 200; pageNo++) {
    const q = new URLSearchParams({
      serviceKey: key,
      pageNo: String(pageNo),
      numOfRows: String(perPage),
      returnType: 'json',
      startLot: String(w),
      endLot: String(e),
      startLat: String(s),
      endLat: String(n),
    });
    const j = await (await fetchRetry(`${base}/V2/api/DSSP-IF-10942?${q}`)).json();
    const code = String(j.header?.resultCode ?? '');
    if (code && code !== '00') {
      const ip = await fetchRetry('https://api.ipify.org', {}, 1)
        .then((r) => r.text())
        .then((t) => t.trim())
        .catch(() => null);
      return out({
        status: 'FAILED',
        resultCode: code,
        resultMsg: j.header?.resultMsg ?? null,
        hint:
          code === '32'
            ? `safetydata.go.kr 마이페이지에서 이 키의 호출 IP에 ${ip ?? '이 PC 공인 IP'} 또는 *.*.*.* 등록`
            : null,
        page: pageNo,
      });
    }
    const body = j.body;
    const items = Array.isArray(body) ? body : (body?.items ?? body?.item ?? []);
    total ??= Number(j.totalCount ?? body?.totalCount ?? j.header?.totalCount ?? NaN);
    rows.push(...items);
    if (items.length < perPage || (Number.isFinite(total) && rows.length >= total)) break;
    await sleep(300);
  }
  const suwon = rows.filter(
    (r) =>
      String(r.ARCD ?? '').startsWith(arcdPrefix) ||
      `${r.DTL_ADRES ?? ''} ${r.RN_DTL_ADRES ?? ''}`.includes(addrMatch),
  );
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const meta = {
    source: '행정안전부_무더위쉼터(재난안전데이터 공유플랫폼 DSSP-IF-10942, dataSn=1338)',
    fetched: new Date().toISOString(),
    bbox: [w, s, e, n],
  };
  save(join(dir, `bbox_${day}.json`), JSON.stringify({ ...meta, total, rows }));
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  save(
    join(dir, `suwon_cooling_shelter_${day}.csv`),
    `\uFEFF${cols.join(',')}\n${suwon.map((r) => cols.map((c) => csvEsc(r[c])).join(',')).join('\n')}\n`,
  );
  out({
    status: 'SUCCEEDED',
    total_reported: Number.isFinite(total) ? total : null,
    in_bbox: rows.length,
    suwon: suwon.length,
    with_coords: suwon.filter((r) => Number(r.LA) > 0 && Number(r.LO) > 0).length,
    columns: cols.length,
  });
}

const run = {
  std: async () => {
    const dir = opt('out-dir', 'data/raw/public-std/suwon');
    const match = opt('match', '수원시');
    const results = [];
    for (const p of positional) {
      const [pk, name] = p.split(':');
      results.push(await std(pk, join(dir, `${name ?? pk}_${pk}.csv`), match));
    }
    out({ status: 'SUCCEEDED', match, results });
  },
  'disabled-facility': disabledFacility,
  'accident-zone': accidentZone,
  'station-elevator': stationElevator,
  'bus-stops': busStops,
  'cooling-shelter': coolingShelter,
}[cmd];
if (!run) {
  process.stderr.write(
    '사용법: pnpm run data:fetch -- <std|disabled-facility|accident-zone|station-elevator|bus-stops|cooling-shelter> … (파일 머리말 참고)\n',
  );
  process.exit(2);
}
await run();
