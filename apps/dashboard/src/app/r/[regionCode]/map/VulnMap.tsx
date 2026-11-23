'use client';

import type {
  AdminEnvLayerResponse,
  AdminEnvMetric,
  AdminPlacesResponse,
  AdminReportPointsResponse,
  AdminSegmentsResponse,
  VulnerabilityLevel,
} from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { envStep, mapStyle, VULN_LEVELS, type MapDotKind, type MapScene } from '@modu/ui/map';
import Link from 'next/link';
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { KakaoMap } from '../../../../components/map/KakaoMap.tsx';

const DASH: Record<string, string | undefined> = {
  solid: undefined,
  longdash: '14 6',
  shortdash: '7 5',
  dot: '1 6',
  shortdot: '1 4',
};
const label = (k: string) => t(k as CopyKey);

function Swatch({ level }: { level: VulnerabilityLevel }) {
  const s = mapStyle().vuln[level];
  return (
    <svg width="56" height="14" aria-hidden="true" focusable="false">
      <line
        x1="2"
        y1="7"
        x2="54"
        y2="7"
        stroke={s.casingColor}
        strokeWidth={s.casingWeight / 2 + 2}
        strokeLinecap="round"
      />
      <line
        x1="2"
        y1="7"
        x2="54"
        y2="7"
        stroke={s.color}
        strokeWidth={s.weight / 1.5}
        strokeDasharray={DASH[s.dash]}
        strokeLinecap="round"
      />
    </svg>
  );
}

const noop = () => () => undefined;

export interface MapLayers {
  reports: AdminReportPointsResponse | 'denied' | null;
  facilities: AdminPlacesResponse | 'denied' | null;
  stops: AdminPlacesResponse | 'denied' | null;
  env: Record<AdminEnvMetric, AdminEnvLayerResponse | 'denied' | null>;
}
type LayerKey = 'reports' | 'facilities' | 'stops' | AdminEnvMetric;
const ENV_KEYS: AdminEnvMetric[] = ['LST', 'NDVI', 'DEM_SLOPE'];
const RAMP = { LST: 'LST', NDVI: 'NDVI', DEM_SLOPE: 'DEM' } as const;

function DotSwatch({ kind }: { kind: MapDotKind }) {
  const d = mapStyle().dot;
  const common = { stroke: d.ring, strokeWidth: 2 };
  return (
    <svg width="24" height="20" aria-hidden="true" focusable="false">
      {kind === 'REPORT' || kind === 'REPORT_REVIEW' ? (
        <>
          <circle
            cx="12"
            cy="10"
            r="8"
            fill={kind === 'REPORT' ? d.report : d.review}
            {...common}
          />
          <text x="12" y="14" textAnchor="middle" fontSize="11" fontWeight="800" fill={d.glyph}>
            {kind === 'REPORT' ? '!' : '?'}
          </text>
        </>
      ) : kind === 'FACILITY' ? (
        <>
          <rect x="3" y="1" width="18" height="18" rx="5" fill={d.facility} {...common} />
          <text x="12" y="14" textAnchor="middle" fontSize="12" fontWeight="800" fill={d.glyph}>
            +
          </text>
        </>
      ) : (
        <rect
          x="7"
          y="5"
          width="10"
          height="10"
          fill={d.busStop}
          {...common}
          transform="rotate(45 12 10)"
        />
      )}
    </svg>
  );
}

function RampSwatch({ metric }: { metric: AdminEnvMetric }) {
  const ramp = mapStyle().env[RAMP[metric]];
  return (
    <svg width="60" height="12" aria-hidden="true" focusable="false">
      {ramp.map((c, i) => (
        <rect key={c} x={i * 12} y="0" width="12" height="12" fill={c} />
      ))}
    </svg>
  );
}

export function VulnMap({
  regionCode,
  data,
  layers,
}: {
  regionCode: string;
  data: AdminSegmentsResponse;
  layers: MapLayers;
}) {
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [shown, setShown] = useState<Set<VulnerabilityLevel>>(() => new Set(VULN_LEVELS));
  const [on, setOn] = useState<Set<LayerKey>>(() => new Set<LayerKey>(['reports']));
  const flip = (k: LayerKey) =>
    setOn((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const tableRef = useRef<HTMLTableElement>(null);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of data.features)
      c[f.properties.vulnerability_level] = (c[f.properties.vulnerability_level] ?? 0) + 1;
    return c;
  }, [data.features]);
  const visible = data.features.filter((f) => shown.has(f.properties.vulnerability_level));
  const [x1, y1, x2, y2] = data.bbox;
  const scene: MapScene = useMemo(
    () => ({
      routes: [],
      blocked: [],
      markers: [],
      segments: visible.map((f) => ({
        id: f.properties.segment_id,
        level: f.properties.vulnerability_level,
        paths: f.geometry.coordinates.map((line) => line.map(([lng, lat]) => ({ lat, lng }))),
      })),
      envLines: ENV_KEYS.flatMap((m) => {
        const l = layers.env[m];
        if (!on.has(m) || !l || l === 'denied') return [];
        return l.features
          .filter((f) => f.properties.percentile !== null)
          .map((f) => ({
            id: `${m}-${f.properties.edge_id}`,
            ramp: RAMP[m],
            step: envStep(f.properties.percentile!),
            path: f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
          }));
      }),
      dots: [
        ...(on.has('reports') && layers.reports && layers.reports !== 'denied'
          ? layers.reports.features.map((f) => ({
              id: f.properties.report_id,
              kind: (f.properties.ai_status === 'UNCERTAIN' || f.properties.ai_status === 'FAILED'
                ? 'REPORT_REVIEW'
                : 'REPORT') as MapDotKind,
              position: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] },
            }))
          : []),
        ...(['facilities', 'stops'] as const).flatMap((k) => {
          const l = layers[k];
          if (!on.has(k) || !l || l === 'denied') return [];
          return l.features.map((f) => ({
            id: `${k}-${f.properties.place_id}`,
            kind: (k === 'facilities' ? 'FACILITY' : 'BUS_STOP') as MapDotKind,
            position: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] },
          }));
        }),
      ],
    }),
    [visible, layers, on],
  );
  const pointLayers = [
    { key: 'reports', kind: 'REPORT', data: layers.reports },
    { key: 'facilities', kind: 'FACILITY', data: layers.facilities },
    { key: 'stops', kind: 'BUS_STOP', data: layers.stops },
  ] as const;
  const toggle = (l: VulnerabilityLevel) =>
    setShown((prev) => {
      const next = new Set(prev);
      if (next.has(l)) next.delete(l);
      else next.add(l);
      return next;
    });

  return (
    <div
      style={{ display: 'grid', gap: 'var(--space-4)' }}
      data-ready={hydrated ? 'true' : 'false'}
    >
      <div className="map-layout">
        <section aria-labelledby="map-legend" data-testid="map-legend" className="card map-panel">
          <h2 id="map-legend">{t('admin.map.legend')}</h2>
          <p className="muted" data-testid="map-policy">
            {data.policy_version
              ? t('admin.map.policy', {
                  version: data.policy_version,
                  at: data.computed_at ? data.computed_at.slice(0, 16).replace('T', ' ') : '',
                })
              : t('admin.map.no_snapshot')}
          </p>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600 }}>{t('admin.map.filter')}</legend>
            <ul
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'grid',
                gap: 0,
              }}
            >
              {VULN_LEVELS.map((l) => (
                <li key={l}>
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      minHeight: 44,
                    }}
                  >
                    <input
                      type="checkbox"
                      data-testid={`filter-${l}`}
                      checked={shown.has(l)}
                      onChange={() => toggle(l)}
                      style={{ width: 20, height: 20 }}
                    />
                    <Swatch level={l} />
                    <span>
                      {label(`admin.priorities.level.${l}`)}, {label(`admin.map.pattern.${l}`)},{' '}
                      {t('admin.map.count', { n: counts[l] ?? 0 })}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }} data-testid="map-layers">
            <legend style={{ fontWeight: 600 }}>{t('admin.map.layers')}</legend>
            <ul
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'grid',
                gap: 0,
              }}
            >
              {pointLayers.map((l) => {
                const ok = !!l.data && l.data !== 'denied';
                const n = ok ? (l.data as AdminPlacesResponse).features.length : 0;
                return (
                  <li key={l.key}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 'var(--space-2)',
                        minHeight: 44,
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid={`layer-${l.key}`}
                        checked={ok && on.has(l.key)}
                        disabled={!ok}
                        onChange={() => flip(l.key)}
                        style={{ width: 20, height: 20 }}
                      />
                      <DotSwatch kind={l.kind} />
                      <span>
                        {label(`admin.map.layer.${l.key}`)},{' '}
                        {label(`admin.map.layer.${l.key}.shape`)},{' '}
                        {l.data === 'denied'
                          ? t('admin.map.layer.denied')
                          : ok
                            ? t('admin.map.count', { n })
                            : t('admin.map.layer.none')}
                      </span>
                    </label>
                  </li>
                );
              })}
              {ENV_KEYS.map((m) => {
                const l = layers.env[m];
                const ok = !!l && l !== 'denied' && l.available;
                return (
                  <li key={m}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 'var(--space-2)',
                        minHeight: 44,
                      }}
                    >
                      <input
                        type="checkbox"
                        data-testid={`layer-${m}`}
                        checked={ok && on.has(m)}
                        disabled={!ok}
                        onChange={() => flip(m)}
                        style={{ width: 20, height: 20 }}
                      />
                      <RampSwatch metric={m} />
                      <span>
                        {label(`admin.map.layer.${m}`)},{' '}
                        {!ok
                          ? t('admin.map.layer.none')
                          : m === 'DEM_SLOPE'
                            ? t('admin.map.layer.dem_note')
                            : t('admin.map.layer.observed', {
                                from: (l as AdminEnvLayerResponse).observed_from ?? '-',
                                to: (l as AdminEnvLayerResponse).observed_to ?? '-',
                              })}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        </section>

        <KakaoMap
          scene={scene}
          center={{ lat: (y1 + y2) / 2, lng: (x1 + x2) / 2 }}
          onShowList={() => tableRef.current?.focus()}
          height={680}
        />
      </div>

      <table
        ref={tableRef}
        tabIndex={-1}
        data-testid="segments-table"
        style={{ borderCollapse: 'collapse', width: '100%' }}
      >
        <caption style={{ textAlign: 'left', fontWeight: 700, padding: 'var(--space-2) 0' }}>
          {t('admin.map.table')} — {t('admin.map.count', { n: visible.length })}
        </caption>
        <thead>
          <tr>
            {[
              'name',
              'level',
              'score',
              'category',
              'issues',
              'reports',
              'inspected',
              'passable',
              'passed',
            ].map((c) => (
              <th
                key={c}
                scope="col"
                style={{
                  textAlign: 'left',
                  padding: 'var(--space-2)',
                  borderBottom: '1px solid var(--color-line-divider)',
                }}
              >
                {label(`admin.map.col.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.length === 0 ? (
            <tr>
              <td colSpan={9} style={{ padding: 'var(--space-3)' }} data-testid="segments-empty">
                {data.features.length === 0 ? t('admin.map.none') : t('admin.map.filtered_none')}
              </td>
            </tr>
          ) : (
            visible.map((f) => {
              const p = f.properties;
              return (
                <tr key={p.segment_id} data-testid="segment-row">
                  <th
                    scope="row"
                    style={{ textAlign: 'left', padding: 'var(--space-2)', fontWeight: 500 }}
                  >
                    <Link
                      href={`/r/${encodeURIComponent(regionCode)}/segments/${p.segment_id}`}
                      data-testid="segment-link"
                    >
                      {p.name ?? t('admin.map.unnamed')}
                    </Link>
                    {p.is_demo ? (
                      <span data-testid="demo-badge" className="badge-demo">
                        {t('badge.demo')}
                      </span>
                    ) : null}
                  </th>
                  <td style={{ padding: 'var(--space-2)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Swatch level={p.vulnerability_level} />
                      {label(`admin.priorities.level.${p.vulnerability_level}`)}
                    </span>
                  </td>
                  <td style={{ padding: 'var(--space-2)' }}>{p.priority_score ?? '-'}</td>
                  <td style={{ padding: 'var(--space-2)' }}>
                    {p.priority_category
                      ? label(`admin.priorities.tab.${p.priority_category}`)
                      : '-'}
                  </td>
                  <td style={{ padding: 'var(--space-2)' }}>{p.open_issue_count}</td>
                  <td style={{ padding: 'var(--space-2)' }}>{p.report_count_30d}</td>
                  <td style={{ padding: 'var(--space-2)' }}>{p.last_inspected_at ?? '-'}</td>
                  <td style={{ padding: 'var(--space-2)' }}>
                    {t(p.verified_passable ? 'admin.map.passable.yes' : 'admin.map.passable.no')}
                  </td>
                  <td style={{ padding: 'var(--space-2)' }} data-testid="segment-passed-cell">
                    {p.passed_30d === null
                      ? t('admin.passed.few')
                      : t('admin.passed.count', { n: p.passed_30d })}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
