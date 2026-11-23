import type { EnvLayerMeta, EnvMetric, EnvTilesMetaResponse, PreferenceKey } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';

const ORDER: { pref: PreferenceKey; metric: EnvMetric }[] = [
  { pref: 'HEAT_REFERENCE', metric: 'LST' },
  { pref: 'PREFER_GREEN', metric: 'NDVI' },
];

export function envLayers(preferences: readonly PreferenceKey[]): EnvMetric[] {
  return ORDER.filter((o) => preferences.includes(o.pref)).map((o) => o.metric);
}

export interface LegendLine {
  metric: EnvMetric;
  kind: 'shown' | 'no_tiles' | 'not_yet';
  text: string;
  encoding: string | null;
  short: string;
  period: string | null;
}

function md(date: string, withYear: boolean): string {
  const [y, m, d] = date.split('-');
  const core = `${Number(m)}.${Number(d)}`;
  return withYear ? `${y}.${core}` : core;
}

export function shortPeriod(
  m: Pick<EnvLayerMeta, 'observed_date' | 'composite_period'>,
  thisYear: number,
): string | null {
  const [from, to] = m.composite_period?.split('/') ?? [];
  if (from && to) {
    const yearOff = Number(from.slice(0, 4)) !== thisYear || Number(to.slice(0, 4)) !== thisYear;
    return `${md(from, yearOff)}~${md(to, yearOff)}`;
  }
  if (!m.observed_date) return null;
  return md(m.observed_date, Number(m.observed_date.slice(0, 4)) !== thisYear);
}

export function observedText(m: Pick<EnvLayerMeta, 'observed_date' | 'composite_period'>): string {
  const [from, to] = m.composite_period?.split('/') ?? [];
  return from && to ? t('env.period', { from, to }) : (m.observed_date ?? '');
}

export function legendLines(
  layers: readonly EnvMetric[],
  meta: EnvTilesMetaResponse | null,
  thisYear: number = new Date().getFullYear(),
): LegendLine[] {
  if (!meta) return [];
  return layers.map((metric) => {
    const m = meta.layers.find((l) => l.metric === metric);
    const name = t(`env.name.${metric}` as CopyKey);
    const short = t(`env.short.${metric}` as CopyKey);
    if (!m || !m.observed_date) {
      return {
        metric,
        kind: 'not_yet',
        text: t('env.not_yet', { name }),
        encoding: null,
        short,
        period: null,
      };
    }
    const period = shortPeriod(m, thisYear);
    if (!m.available) {
      return {
        metric,
        kind: 'no_tiles',
        text: t('env.no_tiles', { name, date: observedText(m) }),
        encoding: null,
        short,
        period,
      };
    }
    return {
      metric,
      kind: 'shown',
      text: t(m.legend.labels_key as CopyKey, { date: observedText(m) }),
      encoding: t(`env.encoding.${m.legend.encoding}` as CopyKey),
      short,
      period,
    };
  });
}

export function tileLayers(
  layers: readonly EnvMetric[],
  meta: EnvTilesMetaResponse | null,
): EnvLayerMeta[] {
  if (!meta) return [];
  return meta.layers.filter((l) => layers.includes(l.metric) && l.available && l.tile_url_template);
}
