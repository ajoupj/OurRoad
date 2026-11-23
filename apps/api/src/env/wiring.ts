import type { Pool } from '@modu/db';
import type { AppConfig } from '../platform/config.ts';
import { createPgObjectStore, createS3ObjectStore } from '../platform/object-store.ts';
import type { EnvTilesDeps } from './tiles.ts';

export function envTilesDepsFrom(config: AppConfig, pool?: Pool): EnvTilesDeps | undefined {
  if (config.ENV_TILE_STORE === 'pg' && pool) {
    return { store: createPgObjectStore(pool), bucket: config.OBJECT_STORE_BUCKET_ENV_TILES };
  }
  if (
    !config.OBJECT_STORE_ENDPOINT ||
    !config.OBJECT_STORE_ACCESS_KEY ||
    !config.OBJECT_STORE_SECRET_KEY
  ) {
    return undefined;
  }
  return {
    store: createS3ObjectStore({
      endpoint: config.OBJECT_STORE_ENDPOINT,
      accessKeyId: config.OBJECT_STORE_ACCESS_KEY,
      secretAccessKey: config.OBJECT_STORE_SECRET_KEY,
      sseBuckets: [],
    }),
    bucket: config.OBJECT_STORE_BUCKET_ENV_TILES,
  };
}
