import type { LatLng, PlaceProvider, ProviderAddress, ProviderPlace } from '../provider.ts';

interface MockPlace extends ProviderPlace {
  aliases?: string[];
}

export const MOCK_PLACES: readonly MockPlace[] = [
  {
    id: 'suwon-station',
    name: '수원역',
    address: '경기 수원시 팔달구 덕영대로 924',
    lat: 37.2659,
    lng: 127.0001,
    category: 'TRANSIT',
  },
  {
    id: 'suwon-station-bus',
    name: '수원역 버스환승센터',
    address: '경기 수원시 팔달구 매산로1가',
    lat: 37.2665,
    lng: 126.999,
    category: 'TRANSIT',
  },
  {
    id: 'suwon-cityhall',
    name: '수원시청',
    address: '경기 수원시 팔달구 효원로 241',
    lat: 37.2636,
    lng: 127.0286,
    category: 'PUBLIC',
    aliases: ['시청'],
  },
  {
    id: 'suwon-cityhall-stn',
    name: '수원시청역',
    address: '경기 수원시 팔달구 권선로 지하',
    lat: 37.2614,
    lng: 127.031,
    category: 'TRANSIT',
    aliases: ['시청역'],
  },
  {
    id: 'paldalmun',
    name: '팔달문',
    address: '경기 수원시 팔달구 정조로 727',
    lat: 37.2778,
    lng: 127.0177,
    category: 'OTHER',
  },
  {
    id: 'hwaseong-haenggung',
    name: '화성행궁',
    address: '경기 수원시 팔달구 정조로 825',
    lat: 37.2817,
    lng: 127.0137,
    category: 'OTHER',
    aliases: ['행궁'],
  },
  {
    id: 'gwanggyo-jungang-stn',
    name: '광교중앙역',
    address: '경기 수원시 영통구 광교중앙로 지하',
    lat: 37.2885,
    lng: 127.0517,
    category: 'TRANSIT',
    aliases: ['광교중앙'],
  },
  {
    id: 'gwanggyo-lake-park',
    name: '광교호수공원',
    address: '경기 수원시 영통구 광교호수로 57',
    lat: 37.2833,
    lng: 127.0656,
    category: 'PARK',
  },
  {
    id: 'ajou-hospital',
    name: '아주대학교병원',
    address: '경기 수원시 영통구 월드컵로 164',
    lat: 37.2797,
    lng: 127.0461,
    category: 'MEDICAL',
    aliases: ['아주대병원'],
  },
  {
    id: 'world-cup-stadium',
    name: '수원월드컵경기장',
    address: '경기 수원시 팔달구 월드컵로 310',
    lat: 37.2865,
    lng: 127.0369,
    category: 'PUBLIC',
  },
  {
    id: 'sports-complex',
    name: '수원종합운동장',
    address: '경기 수원시 장안구 경수대로 893',
    lat: 37.2981,
    lng: 127.0096,
    category: 'PUBLIC',
  },
  {
    id: 'hwaseo-stn',
    name: '화서역',
    address: '경기 수원시 팔달구 화서동',
    lat: 37.2858,
    lng: 126.9906,
    category: 'TRANSIT',
  },
  {
    id: 'skku-stn',
    name: '성균관대역',
    address: '경기 수원시 장안구 율전동',
    lat: 37.3003,
    lng: 126.9711,
    category: 'TRANSIT',
  },
  {
    id: 'seoul-station',
    name: '서울역',
    address: '서울 용산구 한강대로 405',
    lat: 37.5547,
    lng: 126.9707,
    category: 'TRANSIT',
  },
  {
    id: 'busan-station',
    name: '부산역',
    address: '부산 동구 중앙대로 206',
    lat: 35.1151,
    lng: 129.0422,
    category: 'TRANSIT',
  },
];

const squash = (s: string) => s.toLowerCase().replace(/\s/g, '');

function relevance(p: MockPlace, q: string): number {
  const names = [p.name, ...(p.aliases ?? [])].map(squash);
  if (names.some((n) => n === q)) return 3;
  if (names.some((n) => n.startsWith(q))) return 2;
  if (names.some((n) => n.includes(q))) return 1;
  return 0;
}

export function distanceM(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function createMockProvider(): PlaceProvider {
  return {
    name: 'mock',
    async search(query, _near, limit) {
      const q = squash(query);
      return MOCK_PLACES.map((p) => ({ p, r: relevance(p, q) }))
        .filter((x) => x.r > 0)
        .sort((a, b) => b.r - a.r)
        .slice(0, limit)
        .map(({ p }) => ({
          id: p.id,
          name: p.name,
          address: p.address,
          lat: p.lat,
          lng: p.lng,
          category: p.category,
        }));
    },
    async reverse(point): Promise<ProviderAddress> {
      let best: { p: MockPlace; d: number } | undefined;
      for (const p of MOCK_PLACES) {
        const d = distanceM(point, p);
        if (!best || d < best.d) best = { p, d };
      }
      if (best && best.d <= 300) return { label: `${best.p.name} 앞`, address: best.p.address };
      return { label: '선택한 위치', address: '' };
    },
  };
}
