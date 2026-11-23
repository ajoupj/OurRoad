export const LUX = {
  onAbove: 10_000,
  onHoldMs: 3_000,
  offBelow: 5_000,
  offHoldMs: 10_000,
} as const;

export type LuxGate = {
  feed(lux: number, at: number): boolean;
  readonly bright: boolean;
};

export function createLuxGate(c: typeof LUX = LUX): LuxGate {
  let bright = false;
  let since: number | null = null;
  return {
    feed(lux, at) {
      const crossing = bright ? lux < c.offBelow : lux > c.onAbove;
      if (!crossing || !Number.isFinite(lux)) {
        since = null;
        return bright;
      }
      since ??= at;
      if (at - since >= (bright ? c.offHoldMs : c.onHoldMs)) {
        bright = !bright;
        since = null;
      }
      return bright;
    },
    get bright() {
      return bright;
    },
  };
}
