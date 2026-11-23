import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  schemaFilter: ['core', 'ops', 'staging', 'public'],
  strict: true,
  verbose: true,
});
