import walkingAsset from '../../../assets/offline/suwon-citywide.walkpack';
import burdenAsset from '../../../assets/offline/suwon-general-burden.walkpack';
import environmentAsset from '../../../assets/offline/suwon-route-environment.walkpack';
import manifest from '../../../assets/offline/suwon-offline-manifest.json';
import { readWalkingAsset } from './read-walking-asset.ts';
import { decodeWalkingPack, type OfflineWalkingGraph } from './pack.ts';

let pending: Promise<OfflineWalkingGraph> | undefined;

export function loadOfflineWalkingGraph(): Promise<OfflineWalkingGraph> {
  pending ??= Promise.all([
    readWalkingAsset(walkingAsset),
    readWalkingAsset(burdenAsset).catch(() => undefined),
    readWalkingAsset(environmentAsset).catch(() => undefined),
  ])
    .then(([walking, burden, environment]) =>
      decodeWalkingPack(
        walking,
        burden && { bytes: burden, graphSha256: manifest.assets['suwon-citywide.walkpack'].sha256 },
        environment && {
          bytes: environment,
          graphSha256: manifest.assets['suwon-citywide.walkpack'].sha256,
        },
      ),
    )
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
  return pending;
}
