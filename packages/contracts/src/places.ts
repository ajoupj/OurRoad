import { z } from 'zod';

export const Latitude = z.number().min(-90).max(90);
export const Longitude = z.number().min(-180).max(180);

export const PlaceCategory = z.enum([
  'TRANSIT',
  'PUBLIC',
  'MEDICAL',
  'EDUCATION',
  'PARK',
  'SHOPPING',
  'ADDRESS',
  'OTHER',
]);
export type PlaceCategory = z.infer<typeof PlaceCategory>;

export const nonSpaceLength = (s: string): number => s.replace(/\s/g, '').length;

export const normalizePlaceQuery = (s: string): string =>
  s.trim().replace(/\s+/g, ' ').toLowerCase();

export const PLACE_QUERY_MIN = 2;
export const PLACE_QUERY_MAX = 50;
export const PLACE_LIMIT_MAX = 10;

export const PlaceSearchRequest = z
  .strictObject({
    q: z
      .string()
      .max(200)
      .refine((v) => nonSpaceLength(v) >= PLACE_QUERY_MIN, {
        message: `at least ${PLACE_QUERY_MIN} non-space characters`,
      })
      .refine((v) => v.trim().length <= PLACE_QUERY_MAX, {
        message: `at most ${PLACE_QUERY_MAX} characters`,
      })
      .describe('검색어(공백 제외 2자 이상, 앞뒤 공백 제외 50자 이하). 저장하지 않는다.'),
    lat: Latitude.optional().describe('기준점 위도(현재 위치 등). lng와 함께.'),
    lng: Longitude.optional().describe('기준점 경도. lat와 함께.'),
    limit: z.number().int().min(1).max(PLACE_LIMIT_MAX).default(PLACE_LIMIT_MAX),
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), {
    message: 'lat and lng must be given together',
    path: ['lat'],
  })
  .meta({ id: 'PlaceSearchRequest' });
export type PlaceSearchRequest = z.infer<typeof PlaceSearchRequest>;

export const Place = z
  .object({
    place_id: z
      .string()
      .regex(/^poi:[a-z]+:[A-Za-z0-9_.:-]{1,80}$/)
      .describe('poi:<제공자>:<제공자 ID>'),
    name: z.string().min(1),
    address: z.string(),
    lat: Latitude,
    lng: Longitude,
    category: PlaceCategory,
    in_service_area: z.boolean().describe('실증 안내 지역(core.region 경계 + 여유 거리) 안인가'),
    distance_m: z
      .number()
      .int()
      .nonnegative()
      .nullable()
      .describe('기준점에서 직선거리(m). 기준점이 없으면 null'),
  })
  .meta({ id: 'Place' });
export type Place = z.infer<typeof Place>;

export const PlaceSearchResponse = z
  .object({
    items: z.array(Place).max(PLACE_LIMIT_MAX),
    provider: z.string().describe('POI 제공자. 승인 전에는 mock'),
    cached: z.boolean().describe('서버 캐시(정규화 검색어 + 500m 격자, 24시간)에서 왔는가'),
  })
  .meta({ id: 'PlaceSearchResponse' });
export type PlaceSearchResponse = z.infer<typeof PlaceSearchResponse>;

export const ReverseGeocodeRequest = z
  .strictObject({ lat: Latitude, lng: Longitude })
  .meta({ id: 'ReverseGeocodeRequest' });
export type ReverseGeocodeRequest = z.infer<typeof ReverseGeocodeRequest>;

export const ReverseGeocodeResponse = z
  .object({
    label: z.string().min(1).describe('짧은 위치 이름(예: 수원시청 앞)'),
    address: z.string(),
    lat: Latitude,
    lng: Longitude,
    in_service_area: z.boolean(),
  })
  .meta({ id: 'ReverseGeocodeResponse' });
export type ReverseGeocodeResponse = z.infer<typeof ReverseGeocodeResponse>;
