export interface HandoffPoint {
  name: string;
  lat: number;
  lng: number;
}

const part = (p: HandoffPoint) => {
  const name = p.name.replace(/[,/]/g, ' ').trim() || '지점';
  return `${encodeURIComponent(name)},${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
};

export function kakaoTransitUrl(from: HandoffPoint, to: HandoffPoint): string {
  return `https://map.kakao.com/link/by/traffic/${part(from)}/${part(to)}`;
}
