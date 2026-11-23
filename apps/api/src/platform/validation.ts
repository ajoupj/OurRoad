import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { RequestValidationError, toValidationIssues } from './problem.ts';

export function useZodSchemas(app: FastifyInstance): void {
  app.setValidatorCompiler(({ schema }) => (data: unknown) => {
    const result = (schema as z.ZodType).safeParse(data);
    return result.success
      ? { value: result.data }
      : { error: new RequestValidationError(toValidationIssues(result.error)) };
  });
  app.setSerializerCompiler(
    ({ schema }) =>
      (data: unknown) =>
        JSON.stringify((schema as z.ZodType).parse(data)),
  );
}
