import { RouteLevel } from '@modu/contracts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';
import { CompatibleWalkRoute } from '../routes/compatibility.ts';

export const WALK_SESSION_KEY = 'session.walk';
export const WALK_SESSION_TTL_MS = 6 * 60 * 60 * 1000;

const Record = z.strictObject({
  v: z.literal(1),
  route: CompatibleWalkRoute,
  destination: z.strictObject({ lat: z.number(), lng: z.number() }),
  started_at: z.iso.datetime(),
  level: RouteLevel.optional(),
});
export type WalkSessionRecord = z.infer<typeof Record>;

export const routeCache = {
  async save(rec: Omit<WalkSessionRecord, 'v'>): Promise<void> {
    await AsyncStorage.setItem(WALK_SESSION_KEY, JSON.stringify({ v: 1, ...rec }));
  },
  async load(now = Date.now()): Promise<WalkSessionRecord | null> {
    let raw: string | null;
    try {
      raw = await AsyncStorage.getItem(WALK_SESSION_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const rec = Record.parse(JSON.parse(raw));
      if (now - Date.parse(rec.started_at) < WALK_SESSION_TTL_MS) return rec;
    } catch {
      /* 무시 */
    }
    await this.clear();
    return null;
  },
  async clear(): Promise<void> {
    try {
      await AsyncStorage.removeItem(WALK_SESSION_KEY);
    } catch {
      /* 무시 */
    }
  },
};
