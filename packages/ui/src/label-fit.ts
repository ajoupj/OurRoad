function glyphEm(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x4e00 && c <= 0x9fff))
    return 0.87;
  if (ch === ' ') return 0.24;
  if (/[A-Z0-9]/.test(ch)) return 0.62;
  if (/[a-z]/.test(ch)) return 0.52;
  return 0.32;
}

export function estimateTextWidth(text: string, fontPx: number): number {
  let em = 0;
  for (const ch of text) em += glyphEm(ch);
  return em * fontPx;
}

export const BUTTON_CHROME_PX = 20 * 2 + 3 + 1;

export function labelFits(label: string, buttonWidth: number, fontPx: number): boolean {
  return estimateTextWidth(label, fontPx) + BUTTON_CHROME_PX <= buttonWidth;
}
