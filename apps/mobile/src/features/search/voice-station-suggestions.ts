import catalog from '../../../assets/offline/suwon-subway-stations.json';
import { subwayLines } from '../bus/subway-network.ts';

const key = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');

const localStations = catalog.items.map(({ name, aliases }) => ({ name, key: key(name), aliases }));
const networkNames = new Set(
  Object.values(subwayLines).flatMap((stations) => stations.map(([name]) => key(name))),
);
const exactNames = new Set([
  ...networkNames,
  ...localStations.flatMap((station) => [station.key, ...station.aliases.map(key)]),
]);

function differsByOneJamo(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let changed = false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] === b[index]) continue;
    if (changed) return false;
    const first = a[index]!.normalize('NFD');
    const second = b[index]!.normalize('NFD');
    const jamoChanges = [0, 1, 2].filter((slot) => first[slot] !== second[slot]);
    if (jamoChanges.length !== 1) return false;
    changed = true;
  }
  return changed;
}

export function suggestVoiceStation(query: string): string | undefined {
  const term = key(query);
  if (!/^[가-힣]{3,}[역녁]$/u.test(term) || exactNames.has(term)) return undefined;

  const matches = localStations.filter((station) => differsByOneJamo(term, station.key));
  const match = matches[0];
  if (!match || matches.length > 1) return undefined;
  for (const name of networkNames) {
    if (name !== match.key && differsByOneJamo(term, name)) return undefined;
  }
  return match.name;
}
