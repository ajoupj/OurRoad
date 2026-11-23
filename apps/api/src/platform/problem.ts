import {
  PROBLEM_CONTENT_TYPE,
  PROBLEMS,
  problemType,
  type ProblemDetails,
  type ProblemSlug,
  type ValidationIssue,
} from '@modu/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';

export interface ProblemExtras {
  detail?: string;
  errors?: ValidationIssue[];
  checks?: ProblemDetails['checks'];
  status?: number;
}

export function sendProblem(
  req: FastifyRequest,
  reply: FastifyReply,
  slug: ProblemSlug,
  extras: ProblemExtras = {},
): FastifyReply {
  const def = PROBLEMS[slug];
  const status = extras.status ?? def.status;
  const body: ProblemDetails = {
    type: problemType(slug),
    title: def.title,
    status,
    ...(extras.detail ? { detail: extras.detail } : {}),
    instance: req.id,
    title_key: def.title_key,
    ...(extras.errors ? { errors: extras.errors } : {}),
    ...(extras.checks ? { checks: extras.checks } : {}),
  };
  return reply.code(status).type(PROBLEM_CONTENT_TYPE).send(body);
}

export class ProblemError extends Error {
  readonly slug: ProblemSlug;
  readonly extras: ProblemExtras;
  constructor(slug: ProblemSlug, extras: ProblemExtras = {}) {
    super(slug);
    this.name = 'ProblemError';
    this.slug = slug;
    this.extras = extras;
  }
}

export class RequestValidationError extends Error {
  readonly issues: ValidationIssue[];
  constructor(issues: ValidationIssue[]) {
    super('request validation failed');
    this.name = 'RequestValidationError';
    this.issues = issues;
  }
}

export function toValidationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.flatMap((issue) => {
    const base = issue.path.map(String);
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        path: [...base, key].join('.'),
        code: 'unrecognized_keys',
        message: 'Unknown field',
      }));
    }
    return [{ path: base.join('.') || '(root)', code: issue.code, message: issue.message }];
  });
}
