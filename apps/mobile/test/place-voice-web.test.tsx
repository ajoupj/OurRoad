import { startSystemPlaceVoice } from '../src/platform/place-voice-system.ts';
import { startPlaceVoice } from '../src/platform/place-voice.web.ts';

jest.mock('../src/platform/place-voice-system.ts', () => ({
  startSystemPlaceVoice: jest.fn(),
}));

const startSystem = jest.mocked(startSystemPlaceVoice);
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const callbacks = {
  onRecording: jest.fn(),
  onProcessing: jest.fn(),
  onResult: jest.fn(),
  onError: jest.fn(),
};

function setDocument(value: unknown) {
  Object.defineProperty(globalThis, 'document', { configurable: true, value });
}

afterEach(() => {
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
  else Reflect.deleteProperty(globalThis, 'document');
  jest.resetAllMocks();
});

test.each(['permissionsPolicy', 'featurePolicy'])(
  'reports unavailable without starting recognition when %s blocks the microphone',
  (policyProperty) => {
    const allowsFeature = jest.fn(() => false);
    setDocument({ [policyProperty]: { allowsFeature } });

    const session = startPlaceVoice(callbacks);
    session.cancel();

    expect(allowsFeature).toHaveBeenCalledWith('microphone');
    expect(callbacks.onError).toHaveBeenCalledWith('unavailable');
    expect(startSystem).not.toHaveBeenCalled();
  },
);

test.each([{ featurePolicy: { allowsFeature: () => true } }, undefined])(
  'delegates to system recognition if microphone policy does not block it',
  (page) => {
    setDocument(page);
    const session = { finish: jest.fn(), cancel: jest.fn() };
    startSystem.mockReturnValue(session);

    expect(startPlaceVoice(callbacks)).toBe(session);
    expect(startSystem).toHaveBeenCalledWith(callbacks);
    expect(callbacks.onError).not.toHaveBeenCalled();
  },
);
