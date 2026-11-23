import type { WalkRoute } from '@modu/contracts';
import type { OfflineWalkingGraph } from './pack.ts';

const UNKNOWN = 255;

type EdgePart = { edge: number; from: number; to: number };
type Metric = 'worldcover' | 'model' | 'shade';

export function environmentForEdges(
  graph: OfflineWalkingGraph,
  parts: readonly EdgePart[],
): WalkRoute['environment'] {
  let total = 0;
  const known = { worldcover: 0, model: 0, shade: 0 };
  const weighted = { worldcover: 0, model: 0, shade: 0 };
  const metrics: readonly Metric[] = ['worldcover', 'model', 'shade'];
  for (const { edge, from, to } of parts) {
    if (from === to) continue;
    const estimates = graph.edgeEnvironment(edge);
    if (!estimates) return null;
    const length = graph.edgeLengthM(edge) * Math.abs(to - from);
    total += length;
    for (const metric of metrics) {
      const value = estimates[metric];
      if (value === UNKNOWN) continue;
      known[metric] += length;
      weighted[metric] += length * value;
    }
  }
  if (total === 0) return null;
  const percent = (metric: Metric) =>
    known[metric] >= total - 1e-6 ? Math.round(weighted[metric] / total) : undefined;
  const model = percent('model');
  const green = model ?? percent('worldcover');
  const shade = percent('shade');
  if (green === undefined && shade === undefined) return null;
  return {
    heat_percentile: null,
    green_percentile: null,
    lst_observed_date: null,
    ndvi_observed_date: null,
    note_key: 'env.reference_only',
    ranking_applied: false,
    shade_percent: shade ?? null,
    shade_percentile: null,
    canopy_percent: null,
    canopy_observed_date: null,
    hot_spans: [],
    ...(green === undefined
      ? {}
      : {
          green_cover_percent: green,
          green_cover_source: model === undefined ? 'ESA_WORLDCOVER' : 'LANDCOVER_MODEL',
        }),
  };
}
