export const DEFAULT_MAX_BYTES = 400_000;

export function insertBatches(
  prefix: string,
  rows: readonly string[],
  suffix = '',
  maxBytes = DEFAULT_MAX_BYTES,
): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let size = 0;
  const flush = () => {
    if (cur.length) out.push(`begin;\n${prefix} ${cur.join(',\n')}${suffix};\ncommit;`);
    cur = [];
    size = 0;
  };
  for (const r of rows) {
    const len = Buffer.byteLength(r) + 2;
    if (cur.length && size + len + prefix.length + suffix.length > maxBytes) flush();
    cur.push(r);
    size += len;
  }
  flush();
  return out;
}
