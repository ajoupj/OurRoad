import { TOKENS } from './generated/tokens.ts';

export const color = TOKENS.color;
export type ColorTokens = typeof color;

export const type = TOKENS.type;
export type TypeRoleName = Exclude<keyof typeof type, 'family'>;
export interface TypeRole {
  size: number;
  line: number;
  weight: number;
  tracking?: number;
  numeric?: string;
  min?: boolean;
}
export const typeRole = (name: TypeRoleName): TypeRole => type[name] as TypeRole;

export const space = TOKENS.space;
export const radius = TOKENS.radius;
export const size = TOKENS.size;
export const motion = TOKENS.motion;
export const elevation = TOKENS.elevation;
export const mapLine = TOKENS.mapLine;
export const haptics = TOKENS.haptics;
export const textScale = TOKENS.textScale;

export const MIN_TEXT_SIZE = 13;
export const MIN_FONT_WEIGHT = 400;

export type ColorMode = 'standard' | 'high';
export const HIGH_CONTRAST: Readonly<Record<string, string>> = TOKENS.colorHigh;
let activeMode: ColorMode = 'standard';
let useCssColorVariables = false;
export const contrastColorProperty = (path: string): string =>
  `--modu-contrast-${path.replaceAll('.', '-')}`;
export function setColorMode(mode: ColorMode, cssVariables = false): void {
  activeMode = mode;
  useCssColorVariables = cssVariables;
}
export const colorMode = (): ColorMode => activeMode;

export function colorAt(path: string, literalMode?: ColorMode): string {
  let node: unknown = color;
  for (const part of path.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  if (typeof node !== 'string') throw new Error(`color token not found: ${path}`);
  const high = HIGH_CONTRAST[path];
  if (!high) return node;
  if (useCssColorVariables && literalMode === undefined)
    return `var(${contrastColorProperty(path)}, ${node})`;
  if ((literalMode ?? activeMode) === 'high') return high;
  return node;
}
