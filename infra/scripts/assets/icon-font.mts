import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { ROOT, isMain } from '../shared/workspace.mjs';
import ts from 'typescript';
import { encodeSymbol, symbolCodepoints, type EncodedGlyph } from './icon-glyphs.mts';

const MOBILE = join(ROOT, 'apps/mobile');
export const OUT_TTF = join(MOBILE, 'assets/fonts/modu-icons.ttf');
export const OUT_MAP = join(MOBILE, 'assets/fonts/modu-icons.json');

const FONT_NAMES = new Map<number, string>([
  [1, 'Modu Icons'],
  [2, 'Regular'],
  [3, 'Modu Icons'],
  [4, 'Modu Icons'],
  [5, 'Version 1.0'],
  [6, 'ModuIcons'],
  [
    10,
    'Subset of Material Design Icons (pictogrammers.com). Modified: only the glyphs this app uses are kept, layout tables removed, family renamed. Includes original route condition symbols.',
  ],
  [13, 'Apache License 2.0'],
  [14, 'https://www.apache.org/licenses/LICENSE-2.0'],
]);

const vendor = join(
  dirname(createRequire(join(MOBILE, 'package.json')).resolve('@expo/vector-icons/package.json')),
  'build/vendor/react-native-vector-icons',
);
export const SRC_TTF = join(vendor, 'Fonts/MaterialCommunityIcons.ttf');
export const SRC_MAP = join(vendor, 'glyphmaps/MaterialCommunityIcons.json');

const slash = (p: string) => p.replaceAll('\\', '/');

function literalValues(t: ts.Type): Set<string> | null {
  const out = new Set<string>();
  for (const m of t.isUnion() ? t.types : [t]) {
    if (m.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) continue;
    if (!m.isStringLiteral()) return null;
    out.add(m.value);
  }
  return out;
}

export function usedIconNames(): Map<string, string> {
  const cfg = ts.getParsedCommandLineOfConfigFile(
    join(MOBILE, 'tsconfig.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      },
    },
  );
  if (!cfg) throw new Error('apps/mobile/tsconfig.json을 읽지 못했다');
  const program = ts.createProgram({ rootNames: cfg.fileNames, options: cfg.options });
  const checker = program.getTypeChecker();

  const iconFile = program.getSourceFile(slash(join(MOBILE, 'src/ui/Icon.tsx')));
  const moduleSymbol = iconFile && checker.getSymbolAtLocation(iconFile);
  const alias = moduleSymbol
    ? checker.getExportsOfModule(moduleSymbol).find((s) => s.name === 'IconName')
    : undefined;
  if (!alias) throw new Error('apps/mobile/src/ui/Icon.tsx에서 IconName을 찾지 못했다');
  const iconNames = literalValues(checker.getDeclaredTypeOfSymbol(alias));
  if (!iconNames || iconNames.size === 0) throw new Error('IconName이 문자열 이름 묶음이 아니다');

  const coversIcons = (names: Set<string>) => [...iconNames].every((n) => names.has(n));
  const iconSlot = (node: ts.Expression): Set<string> | null => {
    const parent = node.parent;
    if (
      (parent as { name?: ts.Node }).name === node ||
      ts.isLiteralTypeNode(parent) ||
      ts.isImportDeclaration(parent) ||
      ts.isExportDeclaration(parent) ||
      ts.isExternalModuleReference(parent)
    )
      return null;
    let context: ts.Type | undefined;
    try {
      context = checker.getContextualType(node);
    } catch {
      return null;
    }
    const allowed = context ? literalValues(context) : null;
    return allowed && coversIcons(allowed) ? allowed : null;
  };

  const found = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    const allowed = ts.isExpression(node) ? iconSlot(node) : null;
    if (allowed) {
      const literal = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
      const narrow = literal ? null : literalValues(checker.getTypeAtLocation(node));
      const candidates = literal ? [node.text] : narrow && !coversIcons(narrow) ? [...narrow] : [];
      for (const name of candidates) {
        if (!(iconNames.has(name) || !allowed.has(name)) || found.has(name)) continue;
        const sf = node.getSourceFile();
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
        found.set(name, `${slash(relative(ROOT, sf.fileName))}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile || !slash(sf.fileName).startsWith(`${slash(MOBILE)}/`)) continue;
    if (slash(sf.fileName).includes('/node_modules/')) continue;
    visit(sf);
  }
  return found;
}

const pad4 = (b: Buffer) =>
  b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]);

function checksum(b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + b.readUInt32BE(i)) >>> 0;
  return sum;
}

function codepointGlyphs(cmap: Buffer): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const sub = cmap.readUInt32BE(8 + i * 8);
    if (cmap.readUInt16BE(sub) !== 12) continue;
    for (let g = 0; g < cmap.readUInt32BE(sub + 12); g++) {
      const p = sub + 16 + g * 12;
      const start = cmap.readUInt32BE(p);
      for (let c = start; c <= cmap.readUInt32BE(p + 4); c++) {
        out.set(c, cmap.readUInt32BE(p + 8) + (c - start));
      }
    }
  }
  return out;
}

function nameTable(strings: ReadonlyMap<number, string>): Buffer {
  const ids = [...strings.keys()].sort((a, b) => a - b);
  const texts = ids.map((id) => Buffer.from(strings.get(id)!, 'utf16le').swap16());
  const head = Buffer.alloc(6 + ids.length * 12);
  head.writeUInt16BE(ids.length, 2);
  head.writeUInt16BE(head.length, 4);
  let offset = 0;
  ids.forEach((id, i) => {
    const p = 6 + i * 12;
    head.writeUInt16BE(3, p);
    head.writeUInt16BE(1, p + 2);
    head.writeUInt16BE(0x409, p + 4);
    head.writeUInt16BE(id, p + 6);
    head.writeUInt16BE(texts[i]!.length, p + 8);
    head.writeUInt16BE(offset, p + 10);
    offset += texts[i]!.length;
  });
  return Buffer.concat([head, ...texts]);
}

interface ExtraGlyph extends EncodedGlyph {
  codepoint: number;
}

export function cutFont(
  src: Buffer,
  codepoints: readonly number[],
  extras: readonly ExtraGlyph[] = [],
): Buffer {
  const dir = new Map<string, Buffer>();
  for (let i = 0; i < src.readUInt16BE(4); i++) {
    const p = 12 + i * 16;
    const offset = src.readUInt32BE(p + 8);
    dir.set(
      src.toString('latin1', p, p + 4),
      src.subarray(offset, offset + src.readUInt32BE(p + 12)),
    );
  }
  const table = (tag: string): Buffer => {
    const t = dir.get(tag);
    if (!t) throw new Error(`원본 글꼴에 ${tag} 표가 없다`);
    return t;
  };
  for (const tag of ['fpgm', 'prep', 'cvt ', 'CFF ', 'CFF2', 'gvar']) {
    if (dir.has(tag)) throw new Error(`원본 글꼴의 ${tag} 표는 다루지 않는다 — 도구를 고쳐야 한다`);
  }

  const head = Buffer.from(table('head'));
  const hhea = Buffer.from(table('hhea'));
  const maxp = Buffer.from(table('maxp'));
  const glyf = table('glyf');
  const loca = table('loca');
  const hmtx = table('hmtx');
  const longLoca = head.readInt16BE(50) === 1;
  const glyphCount = maxp.readUInt16BE(4);
  const glyphStart = (g: number) =>
    longLoca ? loca.readUInt32BE(g * 4) : loca.readUInt16BE(g * 2) * 2;
  const metricCount = hhea.readUInt16BE(34);
  const metric = (g: number): [number, number] =>
    g < metricCount
      ? [hmtx.readUInt16BE(g * 4), hmtx.readInt16BE(g * 4 + 2)]
      : [
          hmtx.readUInt16BE((metricCount - 1) * 4),
          hmtx.readInt16BE(metricCount * 4 + (g - metricCount) * 2),
        ];

  const glyphOf = codepointGlyphs(table('cmap'));
  const wanted = [...new Set(codepoints)].sort((a, b) => a - b);
  const absent = wanted.filter((c) => !glyphOf.has(c));
  if (absent.length > 0) {
    throw new Error(`원본 글꼴에 없는 코드포인트: ${absent.map((c) => c.toString(16)).join(', ')}`);
  }
  const extraCodepoints = new Set<number>();
  for (const { codepoint } of extras) {
    if (glyphOf.has(codepoint) || extraCodepoints.has(codepoint)) {
      throw new Error(`추가 글리프 코드포인트가 겹친다: ${codepoint.toString(16)}`);
    }
    extraCodepoints.add(codepoint);
  }
  const keep = [...new Set([0, ...wanted.map((c) => glyphOf.get(c)!)])].sort((a, b) => a - b);
  const newId = new Map(keep.map((g, i) => [g, i]));
  const total = keep.length + extras.length;

  const outlines: Buffer[] = [];
  const starts: number[] = [];
  let size = 0;
  const metrics = Buffer.alloc(total * 4);
  keep.forEach((g, i) => {
    if (g >= glyphCount) throw new Error(`글리프 번호 ${g}가 원본 글리프 수를 넘는다`);
    const data = glyf.subarray(glyphStart(g), glyphStart(g + 1));
    if (data.length > 0) {
      const contours = data.readInt16BE(0);
      if (contours < 0) throw new Error(`복합 글리프(${g})는 다루지 않는다 — 도구를 고쳐야 한다`);
      if (contours > 0 && data.readUInt16BE(10 + contours * 2) !== 0) {
        throw new Error(`힌팅 명령이 있는 글리프(${g})는 다루지 않는다 — 도구를 고쳐야 한다`);
      }
    }
    starts.push(size);
    const padded = pad4(data);
    outlines.push(padded);
    size += padded.length;
    const [advance, bearing] = metric(g);
    metrics.writeUInt16BE(advance, i * 4);
    metrics.writeInt16BE(bearing, i * 4 + 2);
  });
  extras.forEach((glyph, index) => {
    const padded = pad4(glyph.data);
    starts.push(size);
    outlines.push(padded);
    size += padded.length;
    const metricOffset = (keep.length + index) * 4;
    metrics.writeUInt16BE(glyph.advance, metricOffset);
    metrics.writeInt16BE(glyph.lsb, metricOffset + 2);
  });
  starts.push(size);
  const newLoca = Buffer.alloc(starts.length * 4);
  starts.forEach((s, i) => newLoca.writeUInt32BE(s, i * 4));

  const entries: [codepoint: number, glyph: number][] = [
    ...wanted.map((c): [number, number] => [c, newId.get(glyphOf.get(c)!)!]),
    ...extras.map((glyph, index): [number, number] => [glyph.codepoint, keep.length + index]),
  ].sort((a, b) => a[0] - b[0]);
  const groups: [start: number, end: number, glyph: number][] = [];
  for (const [c, g] of entries) {
    const last = groups.at(-1);
    if (last && c === last[1] + 1 && g === last[2] + (c - last[0])) last[1] = c;
    else groups.push([c, c, g]);
  }
  const cmap = Buffer.alloc(20 + 16 + groups.length * 12);
  cmap.writeUInt16BE(2, 2);
  [
    [0, 4],
    [3, 10],
  ].forEach(([platform, encoding], i) => {
    cmap.writeUInt16BE(platform!, 4 + i * 8);
    cmap.writeUInt16BE(encoding!, 6 + i * 8);
    cmap.writeUInt32BE(20, 8 + i * 8);
  });
  cmap.writeUInt16BE(12, 20);
  cmap.writeUInt32BE(16 + groups.length * 12, 24);
  cmap.writeUInt32BE(groups.length, 32);
  groups.forEach(([start, end, glyph], i) => {
    cmap.writeUInt32BE(start, 36 + i * 12);
    cmap.writeUInt32BE(end, 40 + i * 12);
    cmap.writeUInt32BE(glyph, 44 + i * 12);
  });

  const post = Buffer.alloc(32);
  table('post').copy(post, 4, 4, 16);
  post.writeUInt32BE(0x00030000, 0);

  head.writeUInt32BE(0, 8);
  head.writeInt16BE(1, 50);
  maxp.writeUInt16BE(total, 4);
  for (const glyph of extras) {
    if (glyph.points > maxp.readUInt16BE(6)) maxp.writeUInt16BE(glyph.points, 6);
    if (glyph.contours > maxp.readUInt16BE(8)) maxp.writeUInt16BE(glyph.contours, 8);
  }
  hhea.writeUInt16BE(total, 34);

  const tables: [tag: string, data: Buffer][] = [
    ['OS/2', table('OS/2')],
    ['cmap', cmap],
    ['glyf', Buffer.concat(outlines)],
    ['head', head],
    ['hhea', hhea],
    ['hmtx', metrics],
    ['loca', newLoca],
    ['maxp', maxp],
    ['name', nameTable(FONT_NAMES)],
    ['post', post],
  ];
  const log = Math.floor(Math.log2(tables.length));
  const header = Buffer.alloc(12 + tables.length * 16);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tables.length, 4);
  header.writeUInt16BE(2 ** log * 16, 6);
  header.writeUInt16BE(log, 8);
  header.writeUInt16BE((tables.length - 2 ** log) * 16, 10);
  const bodies: Buffer[] = [];
  let offset = header.length;
  let headAt = 0;
  tables.forEach(([tag, data], i) => {
    const padded = pad4(data);
    const p = 12 + i * 16;
    header.write(tag, p, 'latin1');
    header.writeUInt32BE(checksum(padded), p + 4);
    header.writeUInt32BE(offset, p + 8);
    header.writeUInt32BE(data.length, p + 12);
    if (tag === 'head') headAt = offset;
    bodies.push(padded);
    offset += padded.length;
  });
  const out = Buffer.concat([header, ...bodies]);
  out.writeUInt32BE((0xb1b0afba - checksum(out)) >>> 0, headAt + 8);
  return out;
}

if (isMain(import.meta.url)) {
  const mdi = JSON.parse(readFileSync(SRC_MAP, 'utf8')) as Record<string, number>;
  const symbols = symbolCodepoints();
  const clashes = Object.keys(symbols).filter((name) => mdi[name] !== undefined);
  if (clashes.length)
    throw new Error(`Material Design Icons와 이름이 겹치는 심볼: ${clashes.join(', ')}`);
  const all = { ...mdi, ...symbols };
  const used = usedIconNames();
  const unknown = [...used].filter(([name]) => all[name] === undefined);
  if (unknown.length > 0) {
    console.error('정의되지 않은 아이콘 이름:');
    for (const [name, where] of unknown) console.error(`  '${name}' — ${where}`);
    process.exit(1);
  }
  if (used.size === 0) {
    console.error('쓰는 아이콘을 하나도 찾지 못했다 — 멈춘다(글꼴을 비우지 않는다)');
    process.exit(1);
  }

  const names = [...used.keys()].sort();
  const map = Object.fromEntries(names.map((n) => [n, all[n]!]));
  mkdirSync(dirname(OUT_TTF), { recursive: true });
  const custom = names.filter((name) => symbols[name] !== undefined);
  writeFileSync(
    OUT_TTF,
    cutFont(
      readFileSync(SRC_TTF),
      names.filter((name) => symbols[name] === undefined).map((name) => map[name]!),
      custom.map((name) => ({ codepoint: symbols[name]!, ...encodeSymbol(name) })),
    ),
  );
  writeFileSync(OUT_MAP, `${JSON.stringify(map, null, 2)}\n`);

  const kb = (n: number) => `${(n / 1024).toFixed(1)}KB`;
  console.log(`아이콘 ${names.length}개(자체 심볼 ${custom.length}개)`);
  console.log(
    `글꼴 ${kb(statSync(SRC_TTF).size)} → ${kb(statSync(OUT_TTF).size)} · 이름표 ${kb(statSync(SRC_MAP).size)} → ${kb(statSync(OUT_MAP).size)}`,
  );
  console.log(`→ ${slash(relative(ROOT, OUT_TTF))}, ${slash(relative(ROOT, OUT_MAP))}`);
}
