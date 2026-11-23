import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  integer,
  timestamp,
  type CheckBuilder,
} from 'drizzle-orm/pg-core';

type GeometryKind = 'Point' | 'LineString' | 'MultiLineString' | 'MultiPolygon';

export const geometry = (kind: GeometryKind) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => `geometry(${kind},4326)`,
  });

export const citext = customType<{ data: string; driverData: string }>({
  dataType: () => 'citext',
});

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const id = () => bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
export const ref = (name: string) => bigint(name, { mode: 'number' });

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
export const rowVersion = () => integer('row_version').notNull().default(1);
export const isDemo = () => boolean('is_demo').notNull().default(false);

const literal = (v: string | number): string =>
  typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`;

export const oneOf = (
  name: string,
  column: string,
  values: readonly (string | number)[],
  { nullable = false } = {},
): CheckBuilder => {
  const list = `"${column}" IN (${values.map(literal).join(', ')})`;
  return check(name, sql.raw(nullable ? `"${column}" IS NULL OR ${list}` : list));
};

export const ck = (name: string, expression: string): CheckBuilder =>
  check(name, sql.raw(expression));

export const publicIdCheck = (table: string, prefix: string): CheckBuilder =>
  ck(`${table}_public_id_ck`, `"public_id" ~ '^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$'`);
