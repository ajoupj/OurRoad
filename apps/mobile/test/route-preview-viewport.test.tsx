import { routePreviewViewport } from '../src/features/routes/preview-viewport.ts';

test.each([
  { height: 740, header: 156 },
  { height: 852, header: 178 },
  { height: 740, header: 282 },
])(
  'budgets the route preview below a measured $header dp header on a $height dp phone',
  ({ height, header }) => {
    const { collapsedLimit } = routePreviewViewport(height, header, 0);
    const { padding } = routePreviewViewport(height, header, collapsedLimit);
    expect(padding).toBeDefined();
    const mapSpace = height - padding!.top - padding!.bottom;
    expect(mapSpace).toBeGreaterThanOrEqual((height - header) / 2 - 25);
    expect(padding!.top).toBeGreaterThan(header);
    expect(padding!.bottom).toBeGreaterThan(collapsedLimit);
  },
);

test('fits to actual sheet measurements and skips fitting behind expanded content', () => {
  expect(routePreviewViewport(800, 0, 300).padding).toBeUndefined();
  const initial = routePreviewViewport(800, 200, 270).padding!;
  const afterTextResizes = routePreviewViewport(800, 200, 350).padding!;
  expect(afterTextResizes.bottom - initial.bottom).toBe(80);
  expect(routePreviewViewport(800, 200, 600).padding).toBeUndefined();
});
