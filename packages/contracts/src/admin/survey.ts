import { z } from 'zod';
import { ReferenceAreaKind } from '../enums.ts';

export const SURVEY_CANDIDATES_MAX = 50;
export const SURVEY_AREAS_MAX = 2000;

const Position = z.tuple([z.number(), z.number()]);

export const AdminSurveyArea = z.strictObject({
  area_id: z.string(),
  kind: ReferenceAreaKind,
  name: z.string(),
  accidents: z.number().int().nullable(),
  casualties: z.number().int().nullable(),
  observed_at: z.iso.date(),
  geometry: z.strictObject({
    type: z.literal('MultiPolygon'),
    coordinates: z.array(z.array(z.array(Position))),
  }),
});
export type AdminSurveyArea = z.infer<typeof AdminSurveyArea>;

export const AdminSurveyCandidate = z.strictObject({
  segment_id: z.string(),
  name: z.string().nullable(),
  length_m: z.number(),
  area_kinds: z.array(ReferenceAreaKind).min(1),
  accidents: z.number().int().nonnegative(),
  areas: z.number().int().positive(),
  reports_30d: z.number().int().nonnegative(),
  geometry: z.strictObject({
    type: z.literal('MultiLineString'),
    coordinates: z.array(z.array(Position)),
  }),
});
export type AdminSurveyCandidate = z.infer<typeof AdminSurveyCandidate>;

export const AdminSurveyResponse = z
  .strictObject({
    region_code: z.string(),
    areas: z.array(AdminSurveyArea).max(SURVEY_AREAS_MAX),
    candidates: z.array(AdminSurveyCandidate).max(SURVEY_CANDIDATES_MAX),
    candidates_total: z.number().int().nonnegative(),
    note_key: z.literal('survey.note'),
  })
  .meta({ id: 'AdminSurveyResponse' });
export type AdminSurveyResponse = z.infer<typeof AdminSurveyResponse>;
