type MeasuredFix = { at: number; accuracyM: number | null };

type NavigationMeasurement = { t: number; accuracy_m: number };

export function preferNavigationFix(
  previous: NavigationMeasurement | null | undefined,
  next: NavigationMeasurement,
  now = Date.now(),
) {
  return preferLocationFix(
    previous && { at: previous.t, accuracyM: previous.accuracy_m },
    { at: next.t, accuracyM: next.accuracy_m },
    now,
  );
}

function radius(fix: MeasuredFix) {
  return fix.accuracyM !== null && Number.isFinite(fix.accuracyM) && fix.accuracyM >= 0
    ? fix.accuracyM
    : Infinity;
}

/** Choose between measurements already validated by the caller's live/cache age policy. */
export function preferLocationFix(
  previous: MeasuredFix | null | undefined,
  next: MeasuredFix,
  now = Date.now(),
): boolean {
  if (!Number.isFinite(next.at) || next.at > now) return false;
  if (!previous || !Number.isFinite(previous.at) || previous.at > now) return true;
  const before = radius(previous);
  const after = radius(next);
  const delta = next.at - previous.at;
  if (delta === 0) return after < before;
  // Android can deliver measurements from independent providers out of order.
  if (delta < 0) return delta >= -2_000 && after < before && after <= before / 2;
  if (before <= 50 && after > Math.max(50, before * 3)) {
    // Give GNSS a bounded chance to recover before falling back to a city-block or larger area.
    const holdMs = after >= 200 ? 30_000 : 10_000;
    return now - previous.at >= holdMs;
  }
  return true;
}
