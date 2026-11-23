import type { StructureImportSummary, StructurePreviewItem } from './import.ts';

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const KIND = { OVERPASS: '고가차도', UNDERPASS: '지하차도' } as const;
const SIDEWALK = { YES: '있음', NO: '없음', UNKNOWN: '모름' } as const;

export function structurePreviewHtml(opts: {
  regionCode: string;
  summary: StructureImportSummary;
  items: StructurePreviewItem[];
  generatedAt: string;
}): string {
  const { summary: s } = opts;
  const rows = opts.items
    .filter((i) => i.inside)
    .sort(
      (a, b) =>
        b.evidenceEdges - a.evidenceEdges ||
        b.evidenceLengthM - a.evidenceLengthM ||
        a.ufid.localeCompare(b.ufid),
    )
    .map((i) => {
      const name = i.name ?? `(이름 없음 ${i.ufid.slice(-6)})`;
      const link =
        i.lat !== null && i.lng !== null
          ? `<a href="https://map.kakao.com/link/map/${encodeURIComponent(name)},${i.lat.toFixed(6)},${i.lng.toFixed(6)}" target="_blank" rel="noopener">카카오맵</a>`
          : '';
      return `<tr${i.evidenceEdges > 0 ? ' class="hit"' : ''}><td>${esc(name)}</td><td>${KIND[i.kind]}</td><td>${SIDEWALK[i.sidewalk]}${i.targeted ? '' : ' (규칙 밖)'}</td><td>${i.lengthM ?? ''}</td><td>${i.evidenceEdges}</td><td>${i.evidenceLengthM}</td><td>${i.shortEdges}</td><td>${i.untaggedRoadwayEdges}</td><td>${i.pedestrianEdges}</td><td>${link}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>지하차도·고가차도 근거 미리보기</title>
<style>
body{font-family:system-ui,sans-serif;margin:16px;color:#1d1d1f}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}
tr.hit td{background:#fff3f0}.sum{margin:8px 0 16px;line-height:1.6}
</style></head><body>
<h1>지하차도·고가차도 근거 미리보기 — ${esc(opts.regionCode)}</h1>
<p class="sum">구조물 ${s.in_area}곳(지역 밖 ${s.outside_area}) · 근거를 붙일 구조물 ${s.matched_structures}곳 · 간선 ${s.evidence_edges}개 ${s.evidence_length_m}m
(통행 불가 — 모든 단계에서 뺌) · 원천 자료에서 보도가 없다고 표시한 차도만 반영<br>
그대로 두는 간선: 구조물 태그 없는 차도(지상 도로) ${s.untagged_roadway_edges} · 보행 길 ${s.pedestrian_edges} · 면 안 길이 기준 미만 ${s.short_edges}<br>
만든 때 ${esc(opts.generatedAt)}. 아무것도 쓰지 않았다 — 확인 뒤 같은 명령에 <code>--apply</code>.</p>
<table><thead><tr><th>이름</th><th>구분</th><th>원천 보도 칸</th><th>연장 m</th><th>근거 간선</th><th>길이 m</th><th>짧아서 뺌</th><th>지상 차도</th><th>보행 길</th><th>지도</th></tr></thead>
<tbody>
${rows}
</tbody></table>
</body></html>
`;
}
