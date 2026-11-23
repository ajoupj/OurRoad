export type BannerTone = 'alert' | 'info' | 'ok';

export const TONE: Record<BannerTone, { bg: string; icon: string; border: string }> = {
  alert: { bg: 'brand.coral-bg', icon: 'brand.coral', border: 'brand.coral' },
  info: { bg: 'status.info-bg', icon: 'ink.600', border: 'line.card' },
  ok: { bg: 'brand.teal-bg', icon: 'brand.teal', border: 'brand.teal' },
};
