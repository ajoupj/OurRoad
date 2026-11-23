'use client';

import {
  ReferenceAreaKind,
  type AdminSurveyResponse,
  type ReferenceAreaKind as AreaKind,
} from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { mapStyle, type MapAreaKind, type MapScene } from '@modu/ui/map';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { KakaoMap } from '../../../../components/map/KakaoMap.tsx';

const AREA_KIND: Record<AreaKind, MapAreaKind> = {
  ACCIDENT_ELDERLY: 'ACCIDENT',
  ACCIDENT_CHILD: 'ACCIDENT',
  ZONE_ELDERLY: 'ZONE',
  ZONE_DISABLED: 'ZONE',
  ZONE_CHILD: 'ZONE',
};
const kindName = (k: AreaKind) => t(`admin.survey.kind.${k}` as CopyKey);
const row = { display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' } as const;

function AreaSwatch({ kind }: { kind: MapAreaKind }) {
  const s = mapStyle().area[kind];
  return (
    <svg width="28" height="18" aria-hidden="true" focusable="false">
      <rect
        x="2"
        y="2"
        width="24"
        height="14"
        rx="3"
        fill={s.fill}
        fillOpacity={s.fillOpacity * 2}
        stroke={s.stroke}
        strokeWidth={2}
        strokeDasharray={s.dash === 'solid' ? undefined : '5 3'}
      />
    </svg>
  );
}

function CandidateSwatch() {
  const s = mapStyle().unverified;
  return (
    <svg width="56" height="14" aria-hidden="true" focusable="false">
      <line
        x1="2"
        y1="7"
        x2="54"
        y2="7"
        stroke={s.casingColor}
        strokeWidth={s.casingWeight / 1.5}
      />
      <line
        x1="2"
        y1="7"
        x2="54"
        y2="7"
        stroke={s.color}
        strokeWidth={s.weight / 1.5}
        strokeDasharray="14 6"
      />
    </svg>
  );
}

export function SurveyView({
  regionCode,
  data,
}: {
  regionCode: string;
  data: AdminSurveyResponse;
}) {
  const [on, setOn] = useState<Set<AreaKind>>(() => new Set(ReferenceAreaKind.options));
  const tableRef = useRef<HTMLTableElement>(null);
  const counts = useMemo(() => {
    const c = new Map<AreaKind, number>();
    for (const a of data.areas) c.set(a.kind, (c.get(a.kind) ?? 0) + 1);
    return c;
  }, [data.areas]);
  const scene: MapScene = useMemo(
    () => ({
      routes: [],
      blocked: [],
      markers: [],
      areas: data.areas
        .filter((a) => on.has(a.kind))
        .map((a) => ({
          id: a.area_id,
          kind: AREA_KIND[a.kind],
          rings: a.geometry.coordinates.map((poly) =>
            (poly[0] ?? []).map(([lng, lat]) => ({ lat, lng })),
          ),
        })),
      unverified: data.candidates.flatMap((c) =>
        c.geometry.coordinates.map((line, i) => ({
          id: `${c.segment_id}:${i}`,
          path: line.map(([lng, lat]) => ({ lat, lng })),
        })),
      ),
    }),
    [data, on],
  );
  const first =
    data.candidates[0]?.geometry.coordinates[0]?.[0] ??
    data.areas[0]?.geometry.coordinates[0]?.[0]?.[0];
  const toggle = (k: AreaKind) =>
    setOn((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <p data-testid="survey-note" style={{ margin: 0, color: 'var(--color-ink-600)' }}>
        {t('survey.note')}
      </p>
      {data.areas.length === 0 ? <p role="status">{t('admin.survey.no_areas')}</p> : null}
      <section
        aria-label={t('admin.survey.legend')}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-4)' }}
      >
        <span style={row}>
          <AreaSwatch kind="ACCIDENT" />
          {t('admin.survey.legend.accident')}
        </span>
        <span style={row}>
          <AreaSwatch kind="ZONE" />
          {t('admin.survey.legend.zone')}
        </span>
        <span style={row}>
          <CandidateSwatch />
          {t('admin.survey.legend.candidate')}
        </span>
      </section>
      <fieldset
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'var(--space-3)',
          border: 0,
          padding: 0,
          margin: 0,
        }}
      >
        <legend style={{ fontWeight: 700, marginBottom: 'var(--space-2)' }}>
          {t('admin.survey.kinds')}
        </legend>
        {ReferenceAreaKind.options.map((k) => (
          <label key={k} style={row}>
            <input
              type="checkbox"
              data-testid={`survey-kind-${k}`}
              checked={on.has(k)}
              onChange={() => toggle(k)}
            />
            {t('admin.survey.area_count', { name: kindName(k), n: counts.get(k) ?? 0 })}
          </label>
        ))}
      </fieldset>
      <KakaoMap
        scene={scene}
        center={first ? { lat: first[1], lng: first[0] } : undefined}
        onShowList={() => tableRef.current?.focus()}
        height={600}
      />
      <p role="status" data-testid="survey-count" style={{ margin: 0 }}>
        {data.candidates.length === 0
          ? t('admin.survey.none')
          : t('admin.survey.count', { total: data.candidates_total, n: data.candidates.length })}
      </p>
      {data.candidates.length > 0 ? (
        <table ref={tableRef} tabIndex={-1} data-testid="survey-table">
          <caption>{t('admin.survey.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('admin.survey.col.rank')}</th>
              <th scope="col">{t('admin.survey.col.segment')}</th>
              <th scope="col">{t('admin.survey.col.areas')}</th>
              <th scope="col">{t('admin.survey.col.accidents')}</th>
              <th scope="col">{t('admin.survey.col.reports')}</th>
              <th scope="col">{t('admin.survey.col.length')}</th>
            </tr>
          </thead>
          <tbody>
            {data.candidates.map((c, i) => (
              <tr key={c.segment_id}>
                <td>{i + 1}</td>
                <td>
                  <Link
                    href={`/r/${encodeURIComponent(regionCode)}/segments/${encodeURIComponent(c.segment_id)}`}
                  >
                    {c.name ?? t('admin.survey.unnamed')}
                  </Link>
                </td>
                <td>{c.area_kinds.map(kindName).join(', ')}</td>
                <td>{c.accidents}</td>
                <td>{c.reports_30d}</td>
                <td>{t('admin.survey.length', { m: Math.round(c.length_m) })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
