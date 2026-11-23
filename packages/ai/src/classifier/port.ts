import type { ReportClassification } from '@modu/contracts';

declare const blurred: unique symbol;
export type BlurredJpeg = Buffer & { readonly [blurred]: true };

export const markBlurred = (jpeg: Buffer): BlurredJpeg => jpeg as BlurredJpeg;

export interface ClassifierUsage {
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
}

export type ClassifierFailure =
  | 'timeout'
  | 'server_error'
  | 'rate_limited'
  | 'network'
  | 'request_error'
  | 'refusal'
  | 'max_tokens'
  | 'invalid_output'
  | 'exception';

export type ClassifierOutcome =
  | { kind: 'RESULT'; result: ReportClassification; model: string; usage: ClassifierUsage }
  | { kind: 'HUMAN_REVIEW'; model: string; reason: 'rules' | 'daily_cap' }
  | { kind: 'FAILED'; model: string; reason: ClassifierFailure; usage?: ClassifierUsage };

export interface ReportClassifier {
  readonly name: string;
  classify(photo: BlurredJpeg): Promise<ClassifierOutcome>;
}
