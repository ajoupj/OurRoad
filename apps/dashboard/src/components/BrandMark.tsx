import Image from 'next/image';
import tile from './brand-tile.png';

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <Image
      className="brand-mark"
      src={tile}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      unoptimized
    />
  );
}
