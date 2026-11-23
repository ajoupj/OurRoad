import { z } from 'zod';
import { ENDPOINTS, PROBLEM_SCHEMA, type EndpointDef } from './endpoints.ts';
import { PROBLEM_CONTENT_TYPE } from './platform.ts';
import { PROBLEMS } from './problems.ts';

type JsonObject = Record<string, unknown>;

const REF = (id: string) => ({ $ref: `#/components/schemas/${id}` });

function schemaId(schema: z.ZodType): string {
  const id = (z.globalRegistry.get(schema) as { id?: string } | undefined)?.id;
  if (!id) throw new Error('OpenAPI에 올리는 스키마는 .meta({ id })가 있어야 한다');
  return id;
}

function components(schemas: z.ZodType[], io: 'input' | 'output'): Record<string, JsonObject> {
  const registry = z.registry<{ id: string }>();
  for (const s of new Set(schemas)) registry.add(s, { id: schemaId(s) });
  const { schemas: out } = z.toJSONSchema(registry, {
    target: 'draft-2020-12',
    io,
    unrepresentable: 'throw',
    uri: (id) => `#/components/schemas/${id}`,
  }) as { schemas: Record<string, JsonObject> };
  return Object.fromEntries(
    Object.entries(out).map(([id, js]) => {
      const { $schema: _s, $id: _i, ...rest } = js;
      return [id, rest];
    }),
  );
}

function operation(ep: EndpointDef): JsonObject {
  const responses: Record<string, JsonObject> = {
    [ep.success.status]: {
      description: ep.success.description,
      headers: {
        'X-Request-Id': { schema: { type: 'string' }, description: '요청 ID(req_<ULID>)' },
        ...(ep.cache ? { 'Cache-Control': { schema: { type: 'string', const: ep.cache } } } : {}),
      },
      ...(ep.success.schema
        ? { content: { 'application/json': { schema: REF(schemaId(ep.success.schema)) } } }
        : {}),
    },
  };
  const byStatus = new Map<number, string[]>();
  for (const slug of ep.problems) {
    const { status } = PROBLEMS[slug];
    byStatus.set(status, [...(byStatus.get(status) ?? []), slug]);
  }
  for (const [status, slugs] of [...byStatus].sort(([a], [b]) => a - b)) {
    responses[status] = {
      description: `problem+json: ${slugs.join(', ')}`,
      ...(status === 429
        ? { headers: { 'Retry-After': { schema: { type: 'integer' }, description: '초' } } }
        : {}),
      content: { [PROBLEM_CONTENT_TYPE.split(';')[0]!]: { schema: REF('ProblemDetails') } },
    };
  }
  return {
    operationId: `${ep.method}${ep.path.replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string) => (c ?? '').toUpperCase())}`,
    summary: ep.summary,
    'x-api-id': ep.apiId,
    security:
      ep.auth === 'device'
        ? [{ DeviceToken: [] }]
        : ep.auth === 'admin'
          ? [{ AdminSession: [] }]
          : [],
    ...(ep.params || ep.query || ep.headers
      ? {
          parameters: [
            ...Object.entries(ep.params?.shape ?? {}).map(([name, field]) => {
              const { $schema: _s, ...schema } = z.toJSONSchema(field as z.ZodType) as JsonObject;
              return { name, in: 'path', required: true, schema };
            }),
            ...Object.entries(ep.query?.shape ?? {}).map(([name, field]) => {
              const { $schema: _s, ...schema } = z.toJSONSchema(field as z.ZodType, {
                io: 'input',
              }) as JsonObject;
              return {
                name,
                in: 'query',
                required: !(field as z.ZodType).safeParse(undefined).success,
                schema,
              };
            }),
            ...(ep.headers ?? []).map((h) => ({
              name: h.name,
              in: 'header',
              required: true,
              description: h.description,
              schema: { type: 'string', ...(h.format ? { format: h.format } : {}) },
            })),
          ],
        }
      : {}),
    ...(ep.body
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: REF(schemaId(ep.body)) } },
          },
        }
      : {}),
    ...(ep.multipart
      ? {
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: [ep.multipart.file, ep.multipart.json],
                  properties: {
                    [ep.multipart.file]: {
                      type: 'string',
                      contentMediaType: 'application/octet-stream',
                      description: ep.multipart.fileDescription,
                    },
                    [ep.multipart.json]: {
                      type: 'string',
                      contentMediaType: 'application/json',
                      contentSchema: REF(schemaId(ep.multipart.jsonSchema)),
                    },
                  },
                },
              },
            },
          },
        }
      : {}),
    responses,
  };
}

export function buildOpenApi(endpoints: readonly EndpointDef[] = ENDPOINTS): JsonObject {
  const paths: Record<string, Record<string, JsonObject>> = {};
  for (const ep of endpoints) {
    paths[ep.path] = { ...(paths[ep.path] ?? {}), [ep.method]: operation(ep) };
  }
  const inputs = endpoints.flatMap((ep) => [
    ...(ep.body ? [ep.body] : []),
    ...(ep.multipart ? [ep.multipart.jsonSchema] : []),
  ]);
  const outputs = [
    ...endpoints.flatMap((ep) => (ep.success.schema ? [ep.success.schema] : [])),
    PROBLEM_SCHEMA,
  ];
  return {
    openapi: '3.1.0',
    info: {
      title: '모두의 길 API',
      version: '0.1.0',
      description:
        '생성물 — packages/contracts의 zod 스키마에서 `pnpm -F @modu/contracts openapi`로 만든다. 손으로 고치지 않는다.',
    },
    paths,
    components: {
      schemas: { ...components(inputs, 'input'), ...components(outputs, 'output') },
      securitySchemes: {
        DeviceToken: {
          type: 'apiKey',
          in: 'header',
          name: 'Authorization',
          description: '`Device <token>` — API-001에서 받은 기기 토큰',
        },
        AdminSession: {
          type: 'apiKey',
          in: 'cookie',
          name: 'modu_admin_session',
          description:
            '관리자 세션 쿠키(HttpOnly·Secure·SameSite=Lax, API-101). 상태 변경 요청은 X-CSRF-Token 헤더도 필요',
        },
      },
    },
  };
}

export const renderOpenApi = (): string => `${JSON.stringify(buildOpenApi(), null, 2)}\n`;
