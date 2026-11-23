export function geojsonRecords(text: string): Record<string, string>[] {
  const fc = JSON.parse(text) as {
    features?: {
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    }[];
  };
  return (fc.features ?? []).map((f) => {
    const props = Object.fromEntries(
      Object.entries(f.properties ?? {}).map(([k, v]) => [
        k,
        v === null || v === undefined ? '' : String(v),
      ]),
    );
    const c = f.geometry?.type === 'Point' ? (f.geometry.coordinates as unknown[]) : null;
    if (c && typeof c[0] === 'number' && typeof c[1] === 'number') {
      props.lng = String(c[0]);
      props.lat = String(c[1]);
    }
    return props;
  });
}
