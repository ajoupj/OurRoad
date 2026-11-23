import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  throw new Error(
    'Usage: node build-offline-bus-stops.mjs <normalized GBIS network.json> <output>',
  );
}

const { source, stops, patterns } = JSON.parse(readFileSync(input, 'utf8'));
if (source.dataKind !== 'static_bus_stop_sequences' || !source.retrievedDate) {
  throw new Error('The source must be a dated GBIS static network export.');
}

const [west, south, east, north] = source.selectionBboxWgs84;
const localStops = stops.filter(
  ({ lat, lng }) => lng >= west && lat >= south && lng <= east && lat <= north,
);
const linesByStop = new Map(localStops.map(({ id }) => [id, new Set()]));
for (const pattern of patterns) {
  if (!pattern.lineName.trim()) continue;
  for (const stop of pattern.stopIds) linesByStop.get(stop)?.add(pattern.lineName.trim());
}

const numbers = new Intl.Collator('ko', { numeric: true });
const rows = localStops
  .map(({ id, name, lat, lng, code }) => {
    const lines = [...linesByStop.get(id)].sort(numbers.compare);
    return [id, name, lat, lng, code || null, lines];
  })
  .filter((row) => row[5].length > 0);

if (rows.length === 0 || new Set(rows.map((row) => row[0])).size !== rows.length) {
  throw new Error('The output needs unique boarding-stop IDs with known lines.');
}

writeFileSync(output, JSON.stringify({ fetched: source.retrievedDate, rows }) + '\n');
console.log(
  `Saved ${rows.length} stops with lines from the GBIS snapshot fetched ${source.retrievedDate}.`,
);
