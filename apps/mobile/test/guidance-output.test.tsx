import { createGuidanceOutput } from '../src/guidance-output/output.ts';

test('replay can only use guidance delivered after stopAll', () => {
  const speak = jest.fn();
  const output = createGuidanceOutput(
    {
      speech: { speak, stop: jest.fn(), koreanAvailable: async () => true },
      haptics: { play: jest.fn(), stop: jest.fn() },
      announcer: { announce: jest.fn() },
    },
    { screenReaderOn: () => false, prefs: () => ({ voice: true, haptic: false }), now: () => 0 },
  );

  output.emit({ type: 'EVT-TURN-LEFT', distanceM: 20 });
  expect(speak).toHaveBeenCalledTimes(1);
  output.replay();
  expect(speak.mock.calls[1]?.[0]).toBe(speak.mock.calls[0]?.[0]);

  output.stopAll();
  output.replay();
  expect(speak).toHaveBeenCalledTimes(2);

  output.emit({ type: 'EVT-TURN-RIGHT', distanceM: 20 });
  expect(speak).toHaveBeenCalledTimes(3);
  expect(speak.mock.calls[2]?.[0]).not.toBe(speak.mock.calls[0]?.[0]);
  output.replay();
  expect(speak.mock.calls[3]?.[0]).toBe(speak.mock.calls[2]?.[0]);
});

test('a playback failure raises the existing voice notice and later speech can recover', async () => {
  const callbacks: { onEnd(): void; onError(): void }[] = [];
  const output = createGuidanceOutput(
    {
      speech: {
        speak: (_, handlers) => callbacks.push(handlers),
        stop: jest.fn(),
        koreanAvailable: async () => true,
      },
      haptics: { play: jest.fn(), stop: jest.fn() },
      announcer: { announce: jest.fn() },
    },
    { screenReaderOn: () => false, prefs: () => ({ voice: true, haptic: false }), now: () => 0 },
  );

  await output.init();
  output.emit({ type: 'EVT-TURN-LEFT', distanceM: 20 });
  callbacks[0]!.onError();
  expect(output.getBanner().notice).toBe('error.tts_unavailable');
  expect(output.getBanner().text).toBeTruthy();

  output.emit({ type: 'EVT-TURN-RIGHT', distanceM: 20 });
  expect(callbacks).toHaveLength(2);
  callbacks[1]!.onEnd();
  expect(output.getBanner().notice).toBeNull();
});

test('a bus voice override is scoped to its own messages and cancels the full bus queue together', () => {
  const speak = jest.fn();
  const stop = jest.fn();
  let voice = false;
  const output = createGuidanceOutput(
    {
      speech: { speak, stop, koreanAvailable: async () => true },
      haptics: { play: jest.fn(), stop: jest.fn() },
      announcer: { announce: jest.fn() },
    },
    { screenReaderOn: () => false, prefs: () => ({ voice, haptic: false }), now: () => 0 },
  );
  const info = (text: string) => ({ screen: text, speech: text });

  output.say('arrival-muted', info('Arrival muted'));
  output.say('bus-reading', info('Reading bus number'), undefined, { voice: true });
  output.say('bus-result', info('Bus number read'), undefined, { voice: true });
  output.say('arrival', info('Bus arriving'));
  expect(speak.mock.calls.map(([text]) => text)).toEqual(['Reading bus number']);

  voice = true;
  output.cancelInfo('bus-reading', 'bus-result');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(speak.mock.calls.map(([text]) => text)).toEqual(['Reading bus number', 'Bus arriving']);
});
