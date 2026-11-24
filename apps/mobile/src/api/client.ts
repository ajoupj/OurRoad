import { DeviceRegisterResponse, ProblemDetails, type ValidationIssue } from '@modu/contracts';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { z } from 'zod';
import { secureStore, STORAGE_KEYS, type KeyValueStore } from '../platform/storage.ts';
import { usesDirectNativeApi } from './runtime.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly slug: string;
  readonly issues: readonly ValidationIssue[];
  readonly detail?: string;
  constructor(
    status: number,
    slug: string,
    issues: readonly ValidationIssue[] = [],
    detail?: string,
  ) {
    super(`api ${status} ${slug}`);
    this.name = 'ApiError';
    this.status = status;
    this.slug = slug;
    this.issues = issues;
    this.detail = detail;
  }
}

export function apiBaseUrl(): string {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  const url =
    typeof extra.apiBaseUrl === 'string' && extra.apiBaseUrl
      ? extra.apiBaseUrl
      : 'https://api.ourroad.life';
  return url.replace(/\/+$/, '');
}

export interface ApiClientOptions {
  baseUrl?: string;
  store?: KeyValueStore;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  serverRequests?: boolean;
}

function responseError(status: number, body: unknown): ApiError {
  const parsed = ProblemDetails.safeParse(body);
  if (!parsed.success) return new ApiError(status, 'unknown');
  return new ApiError(
    status,
    parsed.data.type.split('/').pop() ?? 'unknown',
    parsed.data.errors,
    parsed.data.detail,
  );
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ApiError(0, 'aborted');
}

export function createApiClient(opts: ApiClientOptions = {}) {
  const store = opts.store ?? secureStore;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const doFetch = (url: string, init: RequestInit) => (opts.fetchImpl ?? fetch)(url, init);
  const base = () => opts.baseUrl ?? apiBaseUrl();
  let pendingToken: Promise<string> | null = null;

  type Method = 'POST' | 'GET' | 'DELETE';
  type DecodedResponse = { ok: boolean; status: number; json: unknown };

  async function request(
    path: string,
    body: unknown,
    headers: Record<string, string>,
    {
      method = 'POST',
      signal,
      readSuccessBody = true,
      retryUnauthorized = false,
    }: {
      method?: Method;
      signal?: AbortSignal | undefined;
      readSuccessBody?: boolean;
      retryUnauthorized?: boolean;
    } = {},
  ): Promise<DecodedResponse> {
    assertNotAborted(signal);
    if (opts.serverRequests === false) throw new ApiError(0, 'server-disabled');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    const canceled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('aborted')), {
        once: true,
      });
    });
    const receive = async () => {
      const form = typeof FormData !== 'undefined' && body instanceof FormData;
      const response = await doFetch(`${base()}${path}`, {
        method,
        headers:
          method === 'POST' && !form
            ? { 'content-type': 'application/json', accept: 'application/json', ...headers }
            : { accept: 'application/json', ...headers },
        ...(method === 'POST' ? { body: form ? (body as FormData) : JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const readBody =
        (!response.ok || readSuccessBody) && !(retryUnauthorized && response.status === 401);
      const json: unknown = readBody ? await response.json().catch(() => null) : null;
      return { ok: response.ok, status: response.status, json };
    };
    try {
      return await Promise.race([receive(), canceled]);
    } catch {
      throw new ApiError(0, signal?.aborted ? 'aborted' : 'network');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  async function register(): Promise<string> {
    const version = Constants.expoConfig?.version ?? '0.0.0';
    const res = await request(
      '/v1/devices',
      { platform: Platform.OS === 'ios' ? 'ios' : 'android', app_version: version },
      {},
    );
    if (res.status !== 201) throw responseError(res.status, res.json);
    const token = DeviceRegisterResponse.parse(res.json).device_token;
    await store.set(STORAGE_KEYS.deviceToken, token);
    return token;
  }

  async function deviceToken(forceNew = false): Promise<string> {
    if (opts.serverRequests === false) throw new ApiError(0, 'server-disabled');
    if (!forceNew) {
      const saved = await store.get(STORAGE_KEYS.deviceToken);
      if (saved) return saved;
    }
    pendingToken ??= register().finally(() => {
      pendingToken = null;
    });
    return pendingToken;
  }

  async function send(
    method: Method,
    path: string,
    body: unknown,
    {
      extra = {},
      signal,
      readSuccessBody = true,
    }: {
      extra?: Record<string, string>;
      signal?: AbortSignal | undefined;
      readSuccessBody?: boolean;
    } = {},
  ): Promise<DecodedResponse> {
    assertNotAborted(signal);
    let token = await deviceToken();
    const options = { method, signal, readSuccessBody };
    let res = await request(
      path,
      body,
      { ...extra, authorization: `Device ${token}` },
      { ...options, retryUnauthorized: true },
    );
    if (res.status === 401) {
      assertNotAborted(signal);
      token = await deviceToken(true);
      res = await request(path, body, { ...extra, authorization: `Device ${token}` }, options);
    }
    return res;
  }

  async function call<S extends z.ZodType>(
    method: Method,
    path: string,
    body: unknown,
    schema: S,
    extra: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<z.infer<S>> {
    const res = await send(method, path, body, { extra, signal });
    assertNotAborted(signal);
    if (!res.ok) throw responseError(res.status, res.json);
    return schema.parse(res.json);
  }

  const postForm = <S extends z.ZodType>(
    path: string,
    form: FormData,
    schema: S,
    headers: Record<string, string>,
  ) => call('POST', path, form, schema, headers);

  async function del(path: string): Promise<void> {
    const res = await send('DELETE', path, undefined, { readSuccessBody: false });
    if (res.ok) return;
    throw responseError(res.status, res.json);
  }

  async function postNoContent(path: string, body: unknown): Promise<void> {
    const res = await send('POST', path, body, { readSuccessBody: false });
    if (res.ok) return;
    throw responseError(res.status, res.json);
  }

  const post = <S extends z.ZodType>(
    path: string,
    body: unknown,
    schema: S,
    signal?: AbortSignal,
  ) => call('POST', path, body, schema, undefined, signal);

  const get = <S extends z.ZodType>(path: string, schema: S, signal?: AbortSignal) =>
    call('GET', path, undefined, schema, undefined, signal);

  async function getPublic<S extends z.ZodType>(
    path: string,
    schema: S,
    signal?: AbortSignal,
  ): Promise<z.infer<S>> {
    const res = await request(path, undefined, {}, { method: 'GET', signal });
    assertNotAborted(signal);
    if (!res.ok) throw responseError(res.status, res.json);
    return schema.parse(res.json);
  }

  return { post, postNoContent, get, getPublic, postForm, del, deviceToken };
}

export type ApiClient = ReturnType<typeof createApiClient>;

export const api = createApiClient({ serverRequests: !usesDirectNativeApi });
