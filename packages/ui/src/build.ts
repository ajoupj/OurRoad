type Json = Record<string, unknown>;

const strip = (o: Json): Json =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('$')));

export function renderTokensModule(sources: Record<string, Json>): string {
  const merged = {
    color: (strip(sources.color!) as { color: Json }).color,
    type: (strip(sources.typography!) as { type: Json }).type,
    ...strip(sources.layout!),
    mapLine: (strip(sources.map!) as Record<string, Json>)['map-line'],
    haptics: (strip(sources.haptics!) as { haptics: Json }).haptics,
    textScale: strip(sources['text-scale']!),
    colorHigh: (strip(sources['color-high'] ?? { colorHigh: {} }) as { colorHigh: Json }).colorHigh,
  };
  return [
    '// 생성물 — packages/ui/tokens/*.json에서 `pnpm -F @modu/ui build`로 만든다. 손으로 고치지 않는다.',
    `export const TOKENS = ${JSON.stringify(merged, null, 2)} as const;`,
    '',
  ].join('\n');
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function flatten(prefix: string, node: unknown, out: [string, string][]): void {
  if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node as Json)) {
      if (!k.startsWith('$')) flatten(`${prefix}-${kebab(k)}`, v, out);
    }
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => flatten(`${prefix}-${i + 1}`, v, out));
  } else {
    out.push([prefix, String(node)]);
  }
}

export function renderTokensCss(sources: Record<string, Json>): string {
  const vars: [string, string][] = [];
  flatten('--color', (sources.color as { color: Json }).color, vars);
  const type = (sources.typography as { type: Record<string, Json | string> }).type;
  for (const [name, role] of Object.entries(type)) {
    if (typeof role !== 'object') continue;
    vars.push([`--type-${name}-size`, `${(role.size as number) / 16}rem`]);
    vars.push([`--type-${name}-line`, `${(role.line as number) / 16}rem`]);
    vars.push([`--type-${name}-weight`, String(role.weight)]);
  }
  const layout = sources.layout as Record<string, Json>;
  for (const [k, v] of Object.entries(layout.space ?? {})) vars.push([`--space-${k}`, `${v}px`]);
  for (const [k, v] of Object.entries(layout.radius ?? {})) vars.push([`--radius-${k}`, `${v}px`]);
  for (const [k, v] of Object.entries(layout.size ?? {})) {
    if (!k.includes('-mm')) vars.push([`--size-${k}`, `${v}px`]);
  }
  const dur = (layout.motion as { duration: Json }).duration;
  for (const [k, v] of Object.entries(dur)) vars.push([`--motion-${k}`, `${v}ms`]);
  vars.push(['--motion-easing', String((layout.motion as { easing: Json }).easing.standard)]);
  for (const [k, v] of Object.entries(layout.elevation ?? {}))
    vars.push([`--elevation-${k}`, String(v)]);

  const lines = [
    '/* 생성물 — packages/ui/tokens/*.json에서 `pnpm -F @modu/ui build`로 만든다. 손으로 고치지 않는다. */',
    '@font-face {',
    "  font-family: 'Pretendard';",
    "  src: url('../fonts/PretendardVariable.woff2') format('woff2-variations');",
    '  font-weight: 400 700;',
    '  font-display: swap;',
    '}',
    '',
    ':root {',
    '  color-scheme: light;',
    ...vars.map(([k, v]) => `  ${k}: ${v};`),
    "  --font-sans: 'Pretendard', system-ui, -apple-system, 'Segoe UI', 'Malgun Gothic', sans-serif;",
    '}',
    '',
    'html {',
    '  background: var(--color-surface-bg);',
    '  color: var(--color-ink-900);',
    '  font-family: var(--font-sans);',
    '}',
    '',
    ':focus-visible {',
    '  outline: var(--size-focus-ring) solid var(--color-focus-ring);',
    '  outline-offset: 2px;',
    '}',
    '',
    '@media (prefers-reduced-motion: reduce) {',
    '  *, *::before, *::after {',
    '    animation-duration: 0ms !important;',
    '    transition-duration: 0ms !important;',
    '    scroll-behavior: auto !important;',
    '  }',
    '}',
    '',
  ];
  return lines.join('\n');
}
