import { z } from 'zod';
import { FacilityType, ReportAiStatus, ReportCategory, ReportStatus } from '../enums.ts';
import { ReportPublicCode, ReportPublicId } from '../reports.ts';

const Bbox = z
  .string()
  .regex(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/)
  .optional();
const Position = z.tuple([z.number(), z.number()]);

export const ADMIN_LAYER_LINES_MAX = 5000;
export const ADMIN_LAYER_POINTS_MAX = 5000;

export const AdminEnvMetric = z.enum(['LST', 'NDVI', 'DEM_SLOPE']);
export type AdminEnvMetric = z.infer<typeof AdminEnvMetric>;
export const AdminEnvLayerQuery = z.strictObject({ metric: AdminEnvMetric, bbox: Bbox });
export type AdminEnvLayerQuery = z.infer<typeof AdminEnvLayerQuery>;

export const AdminEnvLayerResponse = z
  .strictObject({
    type: z.literal('FeatureCollection'),
    metric: AdminEnvMetric,
    available: z.boolean(),
    observed_from: z.iso.date().nullable(),
    observed_to: z.iso.date().nullable(),
    method_version: z.string().nullable(),
    note_key: z.enum(['env.reference_only', 'env.dem_reference_only']),
    features: z
      .array(
        z.strictObject({
          type: z.literal('Feature'),
          geometry: z.strictObject({
            type: z.literal('LineString'),
            coordinates: z.array(Position),
          }),
          properties: z.strictObject({
            edge_id: z.string(),
            value: z.number(),
            percentile: z.number().min(0).max(1).nullable(),
            is_demo: z.boolean(),
          }),
        }),
      )
      .max(ADMIN_LAYER_LINES_MAX),
  })
  .meta({ id: 'AdminEnvLayerResponse' });
export type AdminEnvLayerResponse = z.infer<typeof AdminEnvLayerResponse>;

export const AdminReportPointsQuery = z.strictObject({ bbox: Bbox });
export type AdminReportPointsQuery = z.infer<typeof AdminReportPointsQuery>;

export const AdminReportPointsResponse = z
  .strictObject({
    type: z.literal('FeatureCollection'),
    features: z
      .array(
        z.strictObject({
          type: z.literal('Feature'),
          geometry: z.strictObject({ type: z.literal('Point'), coordinates: Position }),
          properties: z.strictObject({
            report_id: ReportPublicId,
            public_code: ReportPublicCode,
            status: ReportStatus,
            ai_status: ReportAiStatus,
            category: ReportCategory.nullable(),
            created_on: z.iso.date(),
            is_demo: z.boolean(),
          }),
        }),
      )
      .max(ADMIN_LAYER_POINTS_MAX),
  })
  .meta({ id: 'AdminReportPointsResponse' });
export type AdminReportPointsResponse = z.infer<typeof AdminReportPointsResponse>;

export const AdminPlaceKind = z.enum(['FACILITY', 'BUS_STOP']);
export type AdminPlaceKind = z.infer<typeof AdminPlaceKind>;
export const AdminPlacesQuery = z.strictObject({ kind: AdminPlaceKind, bbox: Bbox });
export type AdminPlacesQuery = z.infer<typeof AdminPlacesQuery>;

export const AdminPlacesResponse = z
  .strictObject({
    type: z.literal('FeatureCollection'),
    kind: AdminPlaceKind,
    features: z
      .array(
        z.strictObject({
          type: z.literal('Feature'),
          geometry: z.strictObject({ type: z.literal('Point'), coordinates: Position }),
          properties: z.strictObject({
            place_id: z.string(),
            name: z.string(),
            type: z.union([FacilityType, z.literal('BUS_STOP')]),
            verified_on: z.iso.date().nullable(),
            is_demo: z.boolean(),
          }),
        }),
      )
      .max(ADMIN_LAYER_POINTS_MAX),
  })
  .meta({ id: 'AdminPlacesResponse' });
export type AdminPlacesResponse = z.infer<typeof AdminPlacesResponse>;
