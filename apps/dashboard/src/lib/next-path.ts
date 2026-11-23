export function safeNext(next: string | null | undefined): string {
  return next && /^\/(?![/\\])[A-Za-z0-9/_\-.]*$/.test(next) ? next : '/';
}

export function homePath(regions: readonly string[]): string {
  const r = regions[0];
  return r && /^[a-z0-9-]+$/.test(r) ? `/r/${r}` : '/admin';
}
