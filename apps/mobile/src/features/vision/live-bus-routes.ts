const ROUTE_DISAPPEARANCE_GRACE_MS = 2_500;

/** A route needs two observations before speaking and must leave view before repeating. */
export function createLiveBusRouteTracker() {
  let previousRoutes = new Set<string>();
  const visibleRoutes = new Map<string, number>();

  return {
    observe(routes: string[], now: number) {
      const observed = new Set(routes);
      for (const [route, seenAt] of visibleRoutes) {
        if (observed.has(route)) visibleRoutes.set(route, now);
        else if (now - seenAt >= ROUTE_DISAPPEARANCE_GRACE_MS) visibleRoutes.delete(route);
      }

      const added = [...observed].filter(
        (route) => previousRoutes.has(route) && !visibleRoutes.has(route),
      );
      for (const route of added) visibleRoutes.set(route, now);
      previousRoutes = observed;

      return { visible: [...visibleRoutes.keys()], added };
    },
    reset() {
      previousRoutes.clear();
      visibleRoutes.clear();
    },
  };
}
