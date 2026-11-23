export type ArrivalPollDeadline = { key: string; at: number };

export function arrivalPollWindow(
  deadline: { current: ArrivalPollDeadline | null },
  removeSnapshot: (key: string) => void,
  key?: string,
) {
  const cached = deadline.current;
  if (!cached || (key !== undefined && cached.key !== key)) return undefined;
  return {
    wait: Math.max(0, cached.at - Date.now()),
    expire: () => {
      if (deadline.current !== cached) return;
      deadline.current = null;
      removeSnapshot(cached.key);
    },
  };
}
