import {
  defaultSettings,
  setBusLowFloorPreference,
  settingsStore,
  wheelchairMode,
  type DeviceSettings,
} from '../src/features/settings/index.ts';
import { secureStore, STORAGE_KEYS } from '../src/platform/storage.ts';

jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('../src/features/settings/DisplayForm.tsx', () => ({ DisplayForm: () => null }));
jest.mock('../src/platform/secure-kv.ts', () => ({
  secureKv: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
}));

const storage = jest.mocked(secureStore);
const values = new Map<string, string>();

async function hydrate(settings: DeviceSettings) {
  values.set(STORAGE_KEYS.settings, JSON.stringify(settings));
  await settingsStore.hydrate();
}

beforeEach(() => {
  jest.resetAllMocks();
  values.clear();
  storage.get.mockImplementation(async (key) => values.get(key) ?? null);
  storage.set.mockImplementation(async (key, value) => {
    values.set(key, value);
  });
  storage.remove.mockImplementation(async (key) => {
    values.delete(key);
  });
});

test('loads existing settings and saves the optional low-floor preference across reloads', async () => {
  const existing = { ...defaultSettings(false, '2026-11-25'), onboarding_done: true };
  await hydrate(existing);
  expect(settingsStore.getState().settings).toEqual(existing);
  expect(storage.remove).not.toHaveBeenCalled();

  await setBusLowFloorPreference(true);
  await settingsStore.hydrate();
  expect(settingsStore.getState().settings).toMatchObject({
    low_floor_only: true,
    onboarding_done: true,
  });

  await setBusLowFloorPreference(false);
  await settingsStore.hydrate();
  expect(settingsStore.getState().settings?.low_floor_only).toBe(false);
});

test('keeps the preference locked while the wheelchair condition applies', async () => {
  await hydrate({
    ...defaultSettings(false, '2026-11-25'),
    constraints: ['AVOID_NARROW'],
    wheelchair_width_cm: 70,
    low_floor_only: true,
  });

  expect(wheelchairMode(settingsStore.getState().settings)).toBe(true);
  await setBusLowFloorPreference(false);

  expect(settingsStore.getState().settings?.low_floor_only).toBe(true);
  expect(storage.set).not.toHaveBeenCalled();
});

test('finishing an earlier write never restores an earlier filter choice', async () => {
  await hydrate(defaultSettings(false, '2026-11-25'));
  let finishFirstWrite!: () => void;
  const firstWrite = new Promise<void>((resolve) => {
    finishFirstWrite = resolve;
  });
  storage.set.mockImplementationOnce(async (key, value) => {
    await firstWrite;
    values.set(key, value);
  });

  const enabling = setBusLowFloorPreference(true);
  const disabling = setBusLowFloorPreference(false);
  const visibleSelections: (boolean | undefined)[] = [];
  const unsubscribe = settingsStore.subscribe(() => {
    visibleSelections.push(settingsStore.getState().settings?.low_floor_only);
  });
  const immediateSelection = settingsStore.getState().settings?.low_floor_only;
  try {
    finishFirstWrite();
    await Promise.all([enabling, disabling]);
    expect(immediateSelection).toBe(false);
    expect(visibleSelections).not.toContain(true);
  } finally {
    unsubscribe();
  }

  expect(storage.set).toHaveBeenCalledTimes(2);
  expect(storage.set.mock.calls.map(([, value]) => JSON.parse(value).low_floor_only)).toEqual([
    true,
    false,
  ]);
  await settingsStore.hydrate();
  expect(settingsStore.getState().settings?.low_floor_only).toBe(false);
});

test.each([
  { scenario: 'the last write fails', firstWriteFails: false, saved: true },
  { scenario: 'both writes fail', firstWriteFails: true, saved: undefined },
])('restores the most recent saved value when $scenario', async ({ firstWriteFails, saved }) => {
  await hydrate(defaultSettings(false, '2026-11-25'));
  const error = new Error('Storage is unavailable');
  storage.set
    .mockImplementationOnce(async (key, value) => {
      if (firstWriteFails) throw error;
      values.set(key, value);
    })
    .mockRejectedValueOnce(error);

  const results = await Promise.allSettled([
    setBusLowFloorPreference(true),
    setBusLowFloorPreference(false),
  ]);

  expect(results).toEqual([
    firstWriteFails
      ? { status: 'rejected', reason: error }
      : { status: 'fulfilled', value: undefined },
    { status: 'rejected', reason: error },
  ]);
  expect(settingsStore.getState().settings?.low_floor_only).toBe(saved);
  await settingsStore.hydrate();
  expect(settingsStore.getState().settings?.low_floor_only).toBe(saved);
});
