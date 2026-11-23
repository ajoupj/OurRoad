import type { AiModelsResponse, DeviceAiHint } from '@modu/contracts';
import {
  bridgeCall,
  DetectionResult,
  summarizeDetections,
  type BridgeInit,
  type HintModel,
} from '@modu/vision-engine';
import type { VisionRunner } from './runner.ts';

export interface BridgePlan {
  origin: string;
  model: HintModel;
  init: Omit<BridgeInit, 'id' | 'type'>;
}

const ORIGIN = /^(https:\/\/[^/?#\s]+)\//;
const originOf = (url: string) => ORIGIN.exec(url)?.[1] ?? null;

export function planFrom(res: AiModelsResponse): BridgePlan | null {
  const engine = res.engine;
  const m = res.models.find(
    (x) =>
      x.task === 'detection' &&
      x.model_url &&
      x.manifest_url &&
      x.manifest_sha256 &&
      x.manifest_bytes,
  );
  if (!engine || !m || !m.model_url || !m.manifest_url || !m.manifest_sha256) return null;
  if (!m.manifest_bytes) return null;
  const origin = originOf(engine.js.url);
  const urls = [engine.js.url, engine.wasm.url, m.model_url, m.manifest_url];
  if (!origin || urls.some((u) => originOf(u) !== origin)) return null;
  return {
    origin,
    model: { id: m.id, version: m.version, min_confidence: m.min_confidence },
    init: {
      engine: { js: engine.js, wasm: engine.wasm },
      model: {
        onnx: { url: m.model_url, sha256: m.sha256, bytes: m.bytes },
        manifest: { url: m.manifest_url, sha256: m.manifest_sha256, bytes: m.manifest_bytes },
      },
    },
  };
}

export interface BridgeSessionOptions {
  inject: (js: string) => void;
  toBase64: (photoUri: string) => Promise<string>;
  readyTimeoutMs?: number;
  analyzeTimeoutMs?: number;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`${what} timeout`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        ok(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        fail(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

export function createBridgeSession(opts: BridgeSessionOptions) {
  const readyMs = opts.readyTimeoutMs ?? 60_000;
  const analyzeMs = opts.analyzeTimeoutMs ?? 20_000;
  let plan: BridgePlan | null = null;
  let pageUp = false;
  let ready = deferred();
  let nextId = 1;
  const pending = new Map<number, Pending>();

  function sendInit() {
    if (!plan || !pageUp) return;
    const id = nextId++;
    pending.set(id, {
      resolve: () => ready.resolve(),
      reject: (e) => ready.reject(e),
    });
    opts.inject(bridgeCall({ id, type: 'init', ...plan.init }));
  }

  function request(req: { type: 'analyze'; image_b64: string }): Promise<unknown> {
    const id = nextId++;
    const p = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
    opts.inject(bridgeCall({ id, ...req }));
    return withTimeout(p, analyzeMs, 'analyze').finally(() => pending.delete(id));
  }

  const runner: VisionRunner = {
    async analyze(photoUri: string): Promise<DeviceAiHint> {
      await withTimeout(ready.promise, readyMs, 'engine');
      const model = plan;
      if (!model) throw new Error('no plan');
      const raw = await request({ type: 'analyze', image_b64: await opts.toBase64(photoUri) });
      return summarizeDetections(model.model, DetectionResult.parse(raw));
    },
  };

  return {
    runner,
    start(p: BridgePlan | null) {
      if (!p) {
        ready.reject(new Error('unavailable'));
        return;
      }
      plan = p;
      sendInit();
    },
    onMessage(data: string) {
      let msg: { id?: unknown; ok?: unknown; result?: unknown; error?: unknown; page?: unknown };
      try {
        msg = JSON.parse(data) as typeof msg;
      } catch {
        return;
      }
      if (typeof msg.id !== 'number') return;
      if (msg.id === 0 && msg.page === true) {
        if (pageUp) ready = deferred();
        pageUp = true;
        sendInit();
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok === true) p.resolve(msg.result);
      else p.reject(new Error(typeof msg.error === 'string' ? msg.error : 'bridge error'));
    },
    dispose() {
      for (const p of pending.values()) p.reject(new Error('disposed'));
      pending.clear();
      ready.reject(new Error('disposed'));
    },
  };
}

export type BridgeSession = ReturnType<typeof createBridgeSession>;
