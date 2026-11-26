import { Platform } from 'react-native';
import { parseShared, shareLink, SHARE_ORIGIN } from '../src/features/routes/share-link.ts';

const coordinates = { lat: '37.2663', lng: '127.0001', name: '수원역' };

test.each(['http://localhost:8082', 'http://127.0.0.1:8082', 'http://[::1]:8082'])(
  'shares a public destination link from %s',
  (devOrigin) => {
    const platform = jest.replaceProperty(Platform, 'OS', 'web');
    const original = Object.getOwnPropertyDescriptor(globalThis, 'location');
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new URL(devOrigin),
    });
    try {
      const link = new URL(shareLink({ name: '수원역', lat: 37.2663, lng: 127.0001 }));
      expect(link.origin).toBe(SHARE_ORIGIN);
      expect(link.pathname).toBe('/go');
    } finally {
      platform.restore();
      if (original) Object.defineProperty(globalThis, 'location', original);
      else Reflect.deleteProperty(globalThis, 'location');
    }
  },
);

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
