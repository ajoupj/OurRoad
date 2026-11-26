import { isJinjuPoint, type LatLng } from '@modu/nav-core';
import jinjuWalkingAsset from '../../../assets/offline/jinju-citywide.walkpack';
import jinjuManifest from '../../../assets/offline/jinju-offline-manifest.json';
import jinjuEnvironmentAsset from '../../../assets/offline/jinju-route-environment.walkpack';
import jinjuStructures from '../../../assets/offline/jinju-route-structures.json';
import jinjuTerrainAsset from '../../../assets/offline/jinju-terrain.walkpack';
import walkingAsset from '../../../assets/offline/suwon-citywide.walkpack';
import burdenAsset from '../../../assets/offline/suwon-general-burden.walkpack';
import environmentAsset from '../../../assets/offline/suwon-route-environment.walkpack';
import manifest from '../../../assets/offline/suwon-offline-manifest.json';
import { readWalkingAsset } from './read-walking-asset.ts';
import { decodeWalkingPack, type OfflineWalkingGraph } from './pack.ts';

const assets = {
  suwon: {
    graph: walkingAsset,
    burden: burdenAsset,
    environment: environmentAsset,
    terrain: undefined,
    structures: undefined,
    sha256: manifest.assets['suwon-citywide.walkpack'].sha256,
  },
  jinju: {
    graph: jinjuWalkingAsset,
    burden: undefined,
    environment: jinjuEnvironmentAsset,
    terrain: jinjuTerrainAsset,
    structures: jinjuStructures,
    sha256: jinjuManifest.assets['jinju-citywide.walkpack'].sha256,
  },
};
const pending: Partial<Record<keyof typeof assets, Promise<OfflineWalkingGraph>>> = {};

export function loadOfflineWalkingGraph(point: LatLng): Promise<OfflineWalkingGraph> {
  const city = isJinjuPoint(point) ? 'jinju' : 'suwon';
  const { graph, burden, environment, terrain, structures, sha256: graphSha256 } = assets[city];
  pending[city] ??= Promise.all([
    readWalkingAsset(graph),
    burden === undefined ? undefined : readWalkingAsset(burden).catch(() => undefined),
    readWalkingAsset(environment).catch(() => undefined),
    terrain === undefined ? undefined : readWalkingAsset(terrain).catch(() => undefined),
  ])
    .then(([walking, burdenBytes, environmentBytes, terrainBytes]) =>
      decodeWalkingPack(
        walking,
        burdenBytes && { bytes: burdenBytes, graphSha256 },
        environmentBytes && { bytes: environmentBytes, graphSha256 },
        terrainBytes && { bytes: terrainBytes, graphSha256 },
        structures && { data: structures, graphSha256 },
      ),
    )
    .catch((error: unknown) => {
      delete pending[city];
      throw error;
    });
  return pending[city];
}
