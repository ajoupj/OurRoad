import Anthropic from '@anthropic-ai/sdk';
import { ReportClassification } from '@modu/contracts';
import sharp from 'sharp';
import {
  PROMPT_VERSION,
  REPORT_CLASSIFY_SCHEMA,
  REPORT_CLASSIFY_SYSTEM,
  REPORT_CLASSIFY_USER,
} from '../prompt/report-classify.ts';
import type {
  BlurredJpeg,
  ClassifierFailure,
  ClassifierOutcome,
  ClassifierUsage,
  ReportClassifier,
} from './port.ts';

export const DEFAULT_AI_MODEL = 'claude-opus-5-5';
export const CLASSIFY_MAX_EDGE = 1024;
const MAX_TOKENS = 2048;

export interface AnthropicClassifierOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  baseURL?: string;
  now?: () => number;
}

export async function prepareForClassifier(photo: BlurredJpeg): Promise<Buffer> {
  return sharp(photo)
    .resize({
      width: CLASSIFY_MAX_EDGE,
      height: CLASSIFY_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer();
}

function failureOf(err: unknown): ClassifierFailure {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'network';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.InternalServerError) return 'server_error';
  if (err instanceof Anthropic.APIError && typeof err.status === 'number' && err.status >= 500)
    return 'server_error';
  if (err instanceof Anthropic.APIError) return 'request_error';
  return 'exception';
}

export function createAnthropicClassifier(opts: AnthropicClassifierOptions): ReportClassifier {
  const model = opts.model ?? DEFAULT_AI_MODEL;
  const now = opts.now ?? Date.now;
  const client = new Anthropic({
    apiKey: opts.apiKey,
    timeout: opts.timeoutMs ?? 20_000,
    maxRetries: opts.maxRetries ?? 2,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
  });

  return {
    name: `anthropic:${model}:${PROMPT_VERSION}`,
    async classify(photo: BlurredJpeg): Promise<ClassifierOutcome> {
      const image = await prepareForClassifier(photo);
      const started = now();
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await client.beta.messages.create({
          model,
          max_tokens: MAX_TOKENS,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: [
            { type: 'text', text: REPORT_CLASSIFY_SYSTEM, cache_control: { type: 'ephemeral' } },
          ],
          output_config: {
            effort: 'low',
            format: {
              type: 'json_schema',
              schema: REPORT_CLASSIFY_SCHEMA as unknown as Record<string, unknown>,
            },
          },
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: 'image/jpeg',
                    data: image.toString('base64'),
                  },
                },
                { type: 'text', text: REPORT_CLASSIFY_USER },
              ],
            },
          ],
        });
      } catch (err) {
        return { kind: 'FAILED', model, reason: failureOf(err) };
      }
      const usage: ClassifierUsage = {
        latency_ms: Math.max(0, now() - started),
        input_tokens: response.usage.input_tokens,
        output_tokens: response.usage.output_tokens,
      };
      const served = response.model ?? model;
      if (response.stop_reason === 'refusal')
        return { kind: 'FAILED', model: served, reason: 'refusal', usage };
      if (response.stop_reason === 'max_tokens')
        return { kind: 'FAILED', model: served, reason: 'max_tokens', usage };
      const text = response.content
        .flatMap((b) => (b.type === 'text' ? [b.text] : []))
        .join('')
        .trim();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return { kind: 'FAILED', model: served, reason: 'invalid_output', usage };
      }
      const parsed = ReportClassification.safeParse(json);
      if (!parsed.success)
        return { kind: 'FAILED', model: served, reason: 'invalid_output', usage };
      return { kind: 'RESULT', result: parsed.data, model: served, usage };
    },
  };
}
