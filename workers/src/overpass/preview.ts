import type { OverpassImportSummary, OverpassPreviewItem } from './import.ts';

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );

const ACCESS_LABEL: Record<OverpassPreviewItem['access'], string> = {
  STAIRS_ONLY: '계단뿐 → 계단 근거',
  STEP_FREE: '경사로·엘리베이터 → 근거 없음',
  UNKNOWN: '모름 → 근거 없음',
};

function svg(it: OverpassPreviewItem, radiusM: number, fallbackContextM: number): string {
  const contextM = it.contextM ?? fallbackContextM;
  const size = 260;
  const k = size / 2 / contextM;
  const cos = Math.cos((it.lat * Math.PI) / 180);
  const xy = ([lng, lat]: [number, number]): [number, number] => [
    size / 2 + (lng - it.lng) * cos * 111_320 * k,
    size / 2 - (lat - it.lat) * 110_540 * k,
  ];
  const path = (l: [number, number][]) =>
    l
      .map(
        (p, i) =>
          `${i ? 'L' : 'M'}${xy(p)
            .map((v) => v.toFixed(1))
            .join(' ')}`,
      )
      .join('');
  const color = it.access === 'STAIRS_ONLY' ? '#d0342c' : '#1f8a4c';
  const ctx = (it.contextLines ?? []).map((l) => `<path d="${path(l)}"/>`).join('');
  const hit = (it.matchedLines ?? []).map((l) => `<path d="${path(l)}"/>`).join('');
  const cand = (it.candidates ?? [])
    .map((c) => {
      const p = c.lines[0]?.[0];
      const label = p
        ? `<text x="${(xy(p)[0] + 3).toFixed(1)}" y="${(xy(p)[1] - 3).toFixed(1)}" font-size="9" fill="#b35c00">${c.wayId}</text>`
        : '';
      return c.lines.map((l) => `<path d="${path(l)}"/>`).join('') + label;
    })
    .join('');
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(it.name)} 주변 보행망">
<rect width="${size}" height="${size}" fill="#fafafa"/>
<g fill="none" stroke="#b8b8b8" stroke-width="1.2">${ctx}</g>
<g fill="none" stroke="#e08a1e" stroke-width="3" stroke-linecap="round">${cand}</g>
<g fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round">${hit}</g>
<circle cx="${size / 2}" cy="${size / 2}" r="${(radiusM * k).toFixed(1)}" fill="none" stroke="#2f6fde" stroke-dasharray="4 3"/>
<circle cx="${size / 2}" cy="${size / 2}" r="5" fill="#2f6fde"/>
<text x="6" y="${size - 8}" font-size="10" fill="#666">반경 ${contextM}m · 점선 ${radiusM}m</text></svg>`;
}

export function overpassPreviewHtml(opts: {
  regionCode: string;
  summary: OverpassImportSummary;
  items: OverpassPreviewItem[];
  radiusM: number;
  contextM?: number;
  generatedAt: string;
  wayNames?: ReadonlyMap<number, string | null>;
}): string {
  const contextM = opts.contextM ?? 120;
  const osmName = (id: number) => {
    const n = opts.wayNames?.get(id);
    return n ? ` '${esc(n)}'` : '';
  };
  const order: Record<OverpassPreviewItem['access'], number> = {
    STAIRS_ONLY: 0,
    UNKNOWN: 1,
    STEP_FREE: 2,
  };
  const items = opts.items
    .filter((i) => i.inside)
    .sort((a, b) => order[a.access] - order[b.access] || a.name.localeCompare(b.name, 'ko'));
  const s = opts.summary;
  const cards = items
    .map((it) => {
      const ways = it.ways
        .map(
          (w) =>
            `<a href="https://www.openstreetmap.org/way/${w.wayId}">way ${w.wayId}</a>${osmName(w.wayId)} (${w.lengthM}m, ${w.distanceM}m 거리, 간선 ${w.edges}${w.manual ? ', 사람 지정' : ''})`,
        )
        .join('<br>');
      const longs = it.skippedLongWays.length
        ? `<p class="muted">긴 다리 길 빼기: ${it.skippedLongWays.map((w) => `way ${w.wayId}(${w.lengthM}m)`).join(', ')}</p>`
        : '';
      const cands = (it.candidates ?? [])
        .map(
          (c) =>
            `<a href="https://www.openstreetmap.org/way/${c.wayId}">${c.wayId}</a>${osmName(c.wayId)}(${c.distanceM}m 떨어짐, ${c.lengthM}m)`,
        )
        .join(', ');
      const warn =
        it.access === 'STAIRS_ONLY' && it.ways.length === 0
          ? `<p class="warn">반경 안에 다리 길 없음 — 근거 안 붙음. 주황 후보 중 실제 육교가 있으면 '--ways' 파일에 <code>${esc(it.name)},길번호</code>를 적어 다시 미리보기.</p>${cands ? `<p>후보: ${cands}</p>` : '<p class="muted">400m 안 보행 다리 길 없음 — 보행망에 없음(현장 조사 대상)</p>'}`
          : '';
      return `<article class="${it.access}">
<h2>${esc(it.name)}</h2>
<p><b>${ACCESS_LABEL[it.access]}</b> · 원천 편의시설: ${esc(it.facilities || '(빈칸)')} · 근거 간선 ${it.evidenceEdges}</p>
${svg(it, opts.radiusM, contextM)}
<p>${ways || '맞춘 다리 길 없음'}</p>${longs}${warn}
<p><a href="https://map.kakao.com/link/map/${encodeURIComponent(it.name)},${it.lat},${it.lng}">카카오맵</a> ·
<a href="https://www.openstreetmap.org/?mlat=${it.lat}&mlon=${it.lng}#map=19/${it.lat}/${it.lng}">OSM</a></p>
</article>`;
    })
    .join('\n');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>육교 계단 근거 미리보기</title>
<style>
body{font-family:system-ui,-apple-system,"Malgun Gothic",sans-serif;margin:16px;color:#222;background:#fff}
h1{font-size:20px}h2{font-size:16px;margin:0 0 4px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
article{border:1px solid #ddd;border-radius:8px;padding:10px}
article.STAIRS_ONLY{border-color:#d0342c}
p{margin:4px 0;font-size:13px;line-height:1.45}.muted{color:#777}.warn{color:#b35c00;font-weight:600}
table{border-collapse:collapse;font-size:13px}td{padding:2px 10px 2px 0}
</style></head><body>
<h1>육교 계단 근거 미리보기 — ${esc(opts.regionCode)}</h1>
<p>아직 쓰지 않았습니다(미리보기). 빨간 선 간선에 '계단(STAIRS) 위반' 근거가 붙어, 계단 회피 경로에서 빠집니다. 초록 선은 근거를 붙이지 않습니다. 주황 선은 반경 안에서 못 찾은 육교의 가까운 보행 다리 후보입니다(표준데이터 좌표가 실제 육교와 수백 m 떨어진 경우가 있음).</p>
<table>
<tr><td>육교(지역 안)</td><td>${s.in_area} / ${s.overpasses}</td></tr>
<tr><td>계단뿐 · 경사로·엘리베이터 · 모름</td><td>${s.by_access.STAIRS_ONLY} · ${s.by_access.STEP_FREE} · ${s.by_access.UNKNOWN}</td></tr>
<tr><td>다리 길을 찾은 육교(사람 지정)</td><td>${s.matched_overpasses} (${s.manual_overpasses})</td></tr>
<tr><td>계단뿐인데 못 찾음</td><td>${s.unmatched_stairs_only}</td></tr>
<tr><td>근거 붙일 간선 · 길이</td><td>${s.evidence_edges} · ${s.evidence_length_m}m</td></tr>
<tr><td>긴 다리 길 빼기</td><td>${s.skipped_long_ways}</td></tr>
</table>
<p class="muted">만든 때 ${esc(opts.generatedAt)} · 맞추기 반경 ${opts.radiusM}m · 그림 바깥 반경 ${contextM}m</p>
<div class="grid">
${cards}
</div></body></html>
`;
}
