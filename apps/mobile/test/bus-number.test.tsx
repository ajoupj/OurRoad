import {
  busNumbersIn,
  createBusNumberMatcher,
  readConfirmedBusPhotoRoutes,
} from '../src/features/device/bus-number.ts';

test.each([
  ['N13', '13'],
  ['M5107', '5107'],
  ['13', 'N13'],
  ['5107', 'M5107'],
])('keeps route %s distinct from OCR text %s', (target, different) => {
  const matcher = createBusNumberMatcher(target);
  expect(matcher.feed(busNumbersIn(different), 1)).toBe(false);
  expect(matcher.feed(busNumbersIn(different), 1)).toBe(false);
  expect(matcher.feed(busNumbersIn(target), 1)).toBe(false);
  expect(matcher.feed(busNumbersIn(target), 1)).toBe(true);
});

test('continues to normalize full-width numbers and hyphens before matching', () => {
  const matcher = createBusNumberMatcher('１２–１번');
  const numbers = busNumbersIn('12 - 1');
  expect(matcher.feed(numbers, 2)).toBe(false);
  expect(matcher.feed(numbers, 1)).toBe(true);
});

test('only a region-detecting photo reader can return confirmed routes', async () => {
  const uri = 'file:///cache/photo.jpg';
  const readStorefront = jest.fn(async () => busNumbersIn('약국 24시간 영업'));
  const readBusRegion = jest.fn(async () => ['24']);

  expect(await readStorefront()).toEqual(['24']);
  readStorefront.mockClear();
  await expect(
    readConfirmedBusPhotoRoutes({ detectsBusRegion: false, read: readStorefront }, uri),
  ).resolves.toEqual([]);
  expect(readStorefront).not.toHaveBeenCalled();
  await expect(
    readConfirmedBusPhotoRoutes({ detectsBusRegion: true, read: readBusRegion }, uri),
  ).resolves.toEqual(['24']);
  expect(readBusRegion).toHaveBeenCalledWith(uri);
});
