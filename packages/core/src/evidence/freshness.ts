import type { EvidenceAttribute, EvidenceSourceType, EvidenceStatus } from '@modu/contracts';

export interface EvidenceRow {
  attribute: EvidenceAttribute;
  status: EvidenceStatus;
  sourceType: EvidenceSourceType;
  sourceRef: string;
  valueNum: number | null;
  valueText?: string | null;
  observedAt: string;
  verifiedAt: string | null;
  validUntil: string | null;
  supersededBy: number | null;
}

export const DEFAULT_VALIDITY_DAYS = 365;
export const CONSTRUCTION_DEFAULT_DAYS = 30;

const DAY_MS = 86_400_000;

function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

export function effectiveValidUntil(
  e: EvidenceRow,
  validityDays = DEFAULT_VALIDITY_DAYS,
): string | null {
  if (e.validUntil) return e.validUntil;
  if (e.status === 'CONFIRMED_VIOLATION') {
    if (e.attribute === 'CONSTRUCTION') return addDays(e.observedAt, CONSTRUCTION_DEFAULT_DAYS);
    if (e.attribute === 'PASSABLE') return null;
    if (e.sourceType === 'OSM') return null;
  }
  if (e.sourceType === 'OSM') return null;
  const base = e.sourceType === 'INSPECTION' ? (e.verifiedAt ?? e.observedAt) : e.observedAt;
  return addDays(base, validityDays);
}

export function isFresh(
  e: EvidenceRow,
  today: string,
  validityDays = DEFAULT_VALIDITY_DAYS,
): boolean {
  if (e.supersededBy !== null) return false;
  if (e.observedAt > today) return false;
  const until = effectiveValidUntil(e, validityDays);
  return until === null || today <= until;
}

export function koreaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}
