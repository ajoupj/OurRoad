import { expect, it } from 'vitest';
import { maneuverText } from '../src/features/navigate/direction.ts';
import { eventText } from '../src/guidance-output/events.ts';

it('uses the local crossing cue in the navigation card and guidance output', () => {
  const cue = eventText({ type: 'EVT-CROSSING', distanceM: 0 });

  expect(cue).toEqual({
    screen: '횡단보도 구간이에요',
    speech: '횡단보도 구간이에요',
  });
  expect(maneuverText('CROSSING', 'nav.crossing_ahead', 0, false)).toEqual(cue);
  expect(eventText({ type: 'EVT-CROSSING', distanceM: 5 }).speech).toContain('5미터');
  expect(eventText({ type: 'EVT-TURN-LEFT', distanceM: 5 }).speech).toContain('5미터');
});
