'use client';

import type { AdminHeatResponse, ReferenceAreaKind } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { mapStyle, type MapScene } from '@modu/ui/map';
import Link from 'next/link';
import { useMemo, useRef } from 'react';
import { KakaoMap } from '../../../../components/map/KakaoMap.tsx';

const kindName = (k: ReferenceAreaKind) => t(`admin.survey.kind.${k}` as CopyKey);

function HotSwatch() {
  const s = mapStyle().hot;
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
      <line x1="2" y1="7" x2="54" y2="7" stroke={s.color} strokeWidth={s.weight / 1.5} />
    </svg>
  );
}

export function HeatView({ regionCode, data }: { regionCode: string; data: AdminHeatResponse }) {
  const tableRef = useRef<HTMLTableElement>(null);
  const scene: MapScene = useMemo(
    () => ({
      routes: [],
      blocked: [],
      markers: [],
      hot: data.candidates.flatMap((c) =>
        c.geometry.coordinates.map((line, i) => ({
          id: `${c.segment_id}:${i}`,
          path: line.map(([lng, lat]) => ({ lat, lng })),
        })),
      ),
    }),
    [data],
  );
  const first = data.candidates[0]?.geometry.coordinates[0]?.[0];
  return (
    <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <p data-testid="heat-note" style={{ margin: 0, color: 'var(--color-ink-600)' }}>
        {t('heat.note')}
      </p>
      <p data-testid="heat-basis" style={{ margin: 0 }}>
        {t('admin.heat.basis', {
          p: Math.round((1 - data.min_percentile) * 100),
          shade: data.max_shade_pct,
          from: data.lst_observed_from ?? '-',
          to: data.lst_observed_to ?? '-',
        })}
      </p>
      <section
        aria-label={t('admin.survey.legend')}
        style={{ display: 'flex', gap: 'var(--space-4)' }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <HotSwatch />
          {t('admin.heat.legend')}
        </span>
      </section>
      <KakaoMap
        scene={scene}
        center={first ? { lat: first[1], lng: first[0] } : undefined}
        onShowList={() => tableRef.current?.focus()}
        height={600}
      />
      <p role="status" data-testid="heat-count" style={{ margin: 0 }}>
        {data.candidates.length === 0
          ? t('admin.heat.none')
          : t('admin.heat.count', { total: data.candidates_total, n: data.candidates.length })}
      </p>
      {data.candidates.length > 0 ? (
        <table ref={tableRef} tabIndex={-1} data-testid="heat-table">
          <caption>{t('admin.heat.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('admin.survey.col.rank')}</th>
              <th scope="col">{t('admin.survey.col.segment')}</th>
              <th scope="col">{t('admin.heat.col.lst')}</th>
              <th scope="col">{t('admin.heat.col.shade')}</th>
              <th scope="col">{t('admin.heat.col.canopy')}</th>
              <th scope="col">{t('admin.heat.col.shelter')}</th>
              <th scope="col">{t('admin.heat.col.zones')}</th>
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
                <td>{t('admin.heat.lst', { c: c.lst_c })}</td>
                <td>{c.shade_pct === null ? '-' : t('admin.heat.pct', { n: c.shade_pct })}</td>
                <td>{c.canopy_pct === null ? '-' : t('admin.heat.pct', { n: c.canopy_pct })}</td>
                <td>{c.shelter_m === null ? '-' : t('admin.survey.length', { m: c.shelter_m })}</td>
                <td>{c.zone_kinds.length ? c.zone_kinds.map(kindName).join(', ') : '-'}</td>
                <td>{t('admin.survey.length', { m: Math.round(c.length_m) })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
