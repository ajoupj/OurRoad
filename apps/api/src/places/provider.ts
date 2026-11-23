import type { PlaceCategory } from '@modu/contracts';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface ProviderPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  category: PlaceCategory;
  categoryPath?: string;
}

export interface ProviderAddress {
  label: string;
  address: string;
}

export interface PlaceProvider {
  readonly name: string;
  search(query: string, near: LatLng | undefined, limit: number): Promise<ProviderPlace[]>;
  reverse(point: LatLng): Promise<ProviderAddress>;
}

export class ProviderError extends Error {
  readonly kind: 'unavailable' | 'timeout' | 'quota';
  constructor(kind: ProviderError['kind']) {
    super(`place provider ${kind}`);
    this.name = 'ProviderError';
    this.kind = kind;
  }
}

export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ProviderError('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
