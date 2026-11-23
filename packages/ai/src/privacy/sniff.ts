export type ImageKind = 'jpeg' | 'png' | 'heic';

const HEIF_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'mif1',
  'msf1',
  'avif',
]);

export function sniffImage(buf: Uint8Array): ImageKind | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
    return 'png';
  if (buf.length >= 12 && String.fromCharCode(...buf.subarray(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...buf.subarray(8, 12));
    if (HEIF_BRANDS.has(brand)) return 'heic';
  }
  return null;
}

const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u32 = (b: Uint8Array, i: number) =>
  ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;

export function headerSize(buf: Uint8Array): { width: number; height: number } | null {
  const kind = sniffImage(buf);
  if (kind === 'png') {
    if (buf.length < 24) return null;
    const w = u32(buf, 16);
    const h = u32(buf, 20);
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (kind === 'jpeg') {
    let i = 2;
    while (i + 3 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1]!;
      if (marker === 0xff) {
        i += 1;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = u16(buf, i + 2);
      const sof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (sof) {
        if (i + 8 >= buf.length) return null;
        const h = u16(buf, i + 5);
        const w = u16(buf, i + 7);
        return w > 0 && h > 0 ? { width: w, height: h } : null;
      }
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  if (kind === 'heic') {
    for (let i = 4; i + 16 <= buf.length; i++) {
      if (buf[i] === 0x69 && buf[i + 1] === 0x73 && buf[i + 2] === 0x70 && buf[i + 3] === 0x65) {
        const w = u32(buf, i + 8);
        const h = u32(buf, i + 12);
        return w > 0 && h > 0 ? { width: w, height: h } : null;
      }
    }
    return null;
  }
  return null;
}
