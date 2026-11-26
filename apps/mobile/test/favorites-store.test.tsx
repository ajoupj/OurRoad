import { createFavoritesStore, type Favorite } from '../src/features/search/stores.ts';
import { STORAGE_KEYS } from '../src/platform/storage.ts';

jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('../src/platform/secure-kv.ts', () => ({ secureKv: {} }));

const index = STORAGE_KEYS.favoritesIndex;
const place: Omit<Favorite, 'id' | 'name'> = { label: 'CUSTOM', address: '', lat: 37, lng: 127 };

function fakeStore(initial: Favorite[] = []) {
  const values = new Map(
    initial.map((favorite) => [`fav.${favorite.id}`, JSON.stringify(favorite)]),
  );
  values.set(index, JSON.stringify(initial.map((favorite) => favorite.id)));
  const kv = {
    get: jest.fn(async (key: string) => values.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
    remove: jest.fn(async (key: string) => {
      values.delete(key);
    }),
  };
  return { kv, values, store: createFavoritesStore(kv) };
}

test('keeps both concurrent saves and the previous favorites through hydration', async () => {
  const existing = { ...place, id: 'existing', name: 'Existing place' };
  const { kv, store } = fakeStore([existing]);
  const first = store.add({ ...place, name: 'First place' });
  const hydrate = store.hydrate();
  const second = store.add({ ...place, name: 'Second place' });
  await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
  await hydrate;
  const reloaded = createFavoritesStore(kv);
  await reloaded.hydrate();
  expect(reloaded.getState().items.map(({ name }) => name)).toEqual([
    'Existing place',
    'First place',
    'Second place',
  ]);
  expect(kv.set.mock.calls.map(([key]) => key)).not.toContain('fav.existing');
});

test('reordering and removing update the index without writing existing rows again', async () => {
  const { kv, values, store } = fakeStore([
    { ...place, id: 'first', name: 'First place' },
    { ...place, id: 'second', name: 'Second place' },
  ]);
  await store.hydrate();
  await store.move('second', -1);
  expect(values.get(index)).toBe(JSON.stringify(['second', 'first']));
  await store.remove('first');
  expect(values.get(index)).toBe(JSON.stringify(['second']));
  expect(kv.set.mock.calls.map(([key]) => key)).toEqual([index, index]);
  expect(kv.remove).toHaveBeenCalledWith('fav.first');
});

test('recovers from an index write failure and saves the next mutation', async () => {
  const { kv, values, store } = fakeStore();
  kv.set.mockImplementationOnce(async (key, value) => {
    values.set(key, value);
  });
  kv.set.mockRejectedValueOnce(new Error('Write failed'));
  const failed = store.add({ ...place, name: 'Failed place' });
  const succeeding = store.add({ ...place, name: 'Saved place' });
  await expect(failed).rejects.toThrow('Write failed');
  await expect(succeeding).resolves.toBe(true);
  expect(values.size).toBe(2);
  expect(store.getState().items.map(({ name }) => name)).toEqual(['Saved place']);
});
