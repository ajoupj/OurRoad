import { textScale } from './tokens.ts';

export type TextScaleName = keyof typeof textScale.multipliers;
export type ScaleRole = keyof typeof textScale.effective_max;

export const TEXT_SCALE_NAMES = Object.keys(textScale.multipliers) as TextScaleName[];

export function appMultiplier(scale: TextScaleName): number {
  return textScale.multipliers[scale];
}

export function scaledFontSize(tokenSize: number, scale: TextScaleName): number {
  return round(tokenSize * appMultiplier(scale));
}

export function maxFontSizeMultiplier(role: ScaleRole, scale: TextScaleName): number {
  return round(
    Math.max(
      textScale.effective_max[role] / appMultiplier(scale),
      textScale.min_max_font_multiplier,
    ),
  );
}

export function renderedFontSize(
  tokenSize: number,
  scale: TextScaleName,
  role: ScaleRole,
  sys: number,
): number {
  const sysApplied = Math.min(sys, maxFontSizeMultiplier(role, scale));
  return round(scaledFontSize(tokenSize, scale) * sysApplied);
}

export function layoutScale(scale: TextScaleName, sys: number): number {
  return round(appMultiplier(scale) * sys);
}

export function isLargeLayout(scale: TextScaleName, sys: number): boolean {
  return layoutScale(scale, sys) >= textScale.large_layout_threshold;
}

export function iconScale(scale: TextScaleName, sys: number): number {
  return round(Math.min(layoutScale(scale, sys), textScale.icon_max_scale));
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
