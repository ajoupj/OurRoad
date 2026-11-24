import { createLiveBusRouteTracker } from '../src/features/vision/live-bus-routes.ts';
import { busRoutes, parseNativeBusPhotoResult } from '../src/features/vision/native-results.ts';

test('announces only confirmed bus routes and repeats them after leaving view', () => {
  const tracker = createLiveBusRouteTracker();
  const frame = parseNativeBusPhotoResult(
    JSON.stringify({
      width: 640,
      height: 480,
      detections: [
        { box: [12, 16, 34, 20], score: 0.9, route: '12-1', textConfidence: 0.9 },
        { box: [34, 16, 34, 20], score: 0.9, route: '35', textConfidence: 0.79 },
        { box: [56, 16, 34, 20], score: 0.9, route: '7X', textConfidence: 0.95 },
      ],
    }),
  );
  const routes = busRoutes(frame);

  expect(routes).toEqual(['12-1']);
  expect(tracker.observe(routes, 0)).toEqual({ visible: [], added: [] });
  expect(tracker.observe(routes, 500)).toEqual({ visible: ['12-1'], added: ['12-1'] });
  expect(tracker.observe(routes, 1000)).toEqual({ visible: ['12-1'], added: [] });
  expect(tracker.observe([], 3499)).toEqual({ visible: ['12-1'], added: [] });
  expect(tracker.observe([], 3500)).toEqual({ visible: [], added: [] });
  expect(tracker.observe(routes, 4000)).toEqual({ visible: [], added: [] });
  expect(tracker.observe(routes, 4500)).toEqual({ visible: ['12-1'], added: ['12-1'] });
});
