import { ReportCreatedResponse, type ReportMeta } from '@modu/contracts';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { api, ApiError, type ApiClient } from '../../api/client.ts';
import type { ReportDraft } from './draft.ts';
import { appendPhoto } from './photo-part.ts';

export const DEVICE_MAX_EDGE = 2048;

export async function preparePhoto(
  uri: string,
  size?: { width: number; height: number },
): Promise<string> {
  const actions =
    size && Math.max(size.width, size.height) > DEVICE_MAX_EDGE
      ? [
          {
            resize:
              size.width >= size.height ? { width: DEVICE_MAX_EDGE } : { height: DEVICE_MAX_EDGE },
          },
        ]
      : [];
  const out = await manipulateAsync(uri, actions, { compress: 0.85, format: SaveFormat.JPEG });
  return out.uri;
}

export function buildMeta(draft: ReportDraft): ReportMeta {
  if (!draft.location) throw new Error('location required');
  const note = draft.note.trim();
  return {
    client_report_id: draft.clientReportId,
    location: {
      lat: draft.location.lat,
      lng: draft.location.lng,
      accuracy_m: Math.min(500, Math.max(0, Math.round(draft.location.accuracy_m))),
      source: draft.location.source,
    },
    note: note ? note.slice(0, 300) : null,
    ...(draft.shotAt ? { observed_at: draft.shotAt } : {}),
    ...(draft.aiHintAttach && draft.aiHint && draft.aiHint.labels.length
      ? { device_ai_hint: draft.aiHint }
      : {}),
  };
}

export async function buildForm(meta: ReportMeta, photoUri: string): Promise<FormData> {
  const form = new FormData();
  form.append('meta', JSON.stringify(meta));
  await appendPhoto(form, photoUri);
  return form;
}

export type SendResult =
  | { kind: 'ok'; report: ReportCreatedResponse }
  | { kind: 'offline' }
  | { kind: 'daily_limit' }
  | { kind: 'out_of_area' }
  | { kind: 'photo' }
  | { kind: 'failed' };

export async function sendReport(
  meta: ReportMeta,
  photoUri: string,
  client: ApiClient = api,
): Promise<SendResult> {
  try {
    const report = await client.postForm(
      '/v1/reports',
      await buildForm(meta, photoUri),
      ReportCreatedResponse,
      {
        'idempotency-key': meta.client_report_id,
      },
    );
    return { kind: 'ok', report };
  } catch (e) {
    if (!(e instanceof ApiError)) return { kind: 'failed' };
    if (e.slug === 'network' || e.status >= 500) return { kind: 'offline' };
    if (e.slug === 'report-daily-limit' || e.status === 429) return { kind: 'daily_limit' };
    if (e.slug === 'out-of-service-area') return { kind: 'out_of_area' };
    if (e.status === 413 || e.status === 415) return { kind: 'photo' };
    return { kind: 'failed' };
  }
}
