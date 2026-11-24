import { parseShared } from '../src/features/routes/share-link.ts';

const coordinates = { lat: '37.2663', lng: '127.0001', name: '수원역' };

test('accepts explicit zero coordinates and trims a shared place name', () => {
  expect(parseShared({ lat: '0', lng: '0', name: ' 수원역 ' })).toEqual({
    lat: 0,
    lng: 0,
    name: '수원역',
  });
});

test.each([
  ['missing latitude', { ...coordinates, lat: undefined }],
  ['blank latitude', { ...coordinates, lat: ' ' }],
  ['empty longitude', { ...coordinates, lng: '' }],
  ['out-of-range latitude', { ...coordinates, lat: '91' }],
  ['repeated longitude', { ...coordinates, lng: ['127.0001', '127.0002'] }],
  ['repeated place name', { ...coordinates, name: ['수원역', '용산역'] }],
] as const)('rejects a shared place with %s', (_label, params) => {
  expect(parseShared(params)).toBeNull();
});
