import cookie from '@fastify/cookie';
import {
  AdminAuditQuery,
  AdminAuditResponse,
  AdminInviteAcceptRequest,
  AdminInviteParams,
  AdminInviteResponse,
  AdminLoginRequest,
  AdminMeResponse,
  AdminUser,
  AdminUserCreatedResponse,
  AdminUserCreateRequest,
  AdminUserParams,
  AdminUserPatchRequest,
  AdminUsersQuery,
  AdminUsersResponse,
  AdminRegionParams,
  AdminReportDetail,
  AdminReportMergeRequest,
  AdminReportParams,
  AdminReportPhotoParams,
  AdminReportsQuery,
  AdminReportsResponse,
  AdminReportTransitionRequest,
  AdminActionCreateRequest,
  AdminActionParams,
  AdminActionPatchRequest,
  AdminActionsQuery,
  AdminActionsResponse,
  AdminInspectionRequest,
  AdminIssueDetail,
  AdminIssueParams,
  AdminIssuesQuery,
  AdminPrioritiesQuery,
  AdminRegionSummary,
  AdminSegmentsQuery,
  AdminSegmentDetail,
  AdminSegmentParams,
  AdminEnvLayerQuery,
  AdminEnvLayerResponse,
  AdminReportPointsQuery,
  AdminReportPointsResponse,
  AdminPlacesQuery,
  AdminPlacesResponse,
  AdminSurveyResponse,
  AdminHeatResponse,
  AdminSegmentsResponse,
  AdminPrioritiesResponse,
  AdminIssuesResponse,
  OpsDataSourcesResponse,
  OpsJobParams,
  OpsJobRunResponse,
  OpsJobsResponse,
  OpsPoliciesResponse,
  OpsPolicyCreatedResponse,
  OpsPolicyCreateRequest,
} from '@modu/contracts';
import type { ServerContext } from '../context.ts';
import { createAdminSessions } from '../platform/admin-session.ts';
import { ProblemError } from '../platform/problem.ts';
import { LIMITS } from '../platform/rate-limit.ts';
import { listAudit } from './audit.ts';
import { createAuthHandlers } from './auth.ts';
import { requirePermission, type GuardDeps } from './guard.ts';
import { createUserHandlers } from './users.ts';
import { createAdminReportHandlers } from './reports.ts';
import { createAdminIssueHandlers } from './issues.ts';
import { createAdminPriorityHandlers } from './priorities.ts';
import { createAdminLayerHandlers } from './layers.ts';
import { createAdminSurveyHandlers } from './survey.ts';
import { createAdminHeatHandlers } from './heat.ts';
import { createAdminSegmentHandlers } from './segments.ts';
import { createAdminSummaryHandlers } from './summary.ts';
import { createOpsHandlers } from './ops.ts';
import type { ReportsDeps } from '../reports/deps.ts';

export interface AdminDeps {
  now?: () => Date;
}

export function registerAdminRoutes(
  ctx: ServerContext,
  deps: AdminDeps = {},
  reportsDeps: ReportsDeps | null = null,
): void {
  const { app, pool, config, rateLimit } = ctx;
  const now = deps.now ?? (() => new Date());
  const sessions = createAdminSessions({ pool, secret: config.ADMIN_SESSION_SECRET, now });
  const common = {
    pool,
    sessions,
    sessionSecret: config.ADMIN_SESSION_SECRET,
    totpKey: config.ADMIN_TOTP_ENC_KEY,
    now,
  };
  const auth = createAuthHandlers(common);
  const users = createUserHandlers(common);
  const guard: GuardDeps = { db: pool, secret: config.ADMIN_SESSION_SECRET };
  const requireAdmin = sessions.requireAdmin;
  const reports = createAdminReportHandlers({ pool, guard, reports: reportsDeps, now });
  const issues = createAdminIssueHandlers({ pool, guard, now });
  const priorities = createAdminPriorityHandlers({ pool, guard });
  const summaries = createAdminSummaryHandlers({ pool, guard, now });
  const segments = createAdminSegmentHandlers({ pool, guard, now });
  const layers = createAdminLayerHandlers({ pool, guard });
  const survey = createAdminSurveyHandlers({ pool, guard, now });
  const heat = createAdminHeatHandlers({ pool, guard });

  void app.register(async (scope) => {
    await scope.register(cookie);
    scope.decorateRequest('admin', null);

    scope.post(
      '/v1/admin/session',
      {
        schema: { body: AdminLoginRequest },
        onRequest: [rateLimit(LIMITS['API-101'])],
      },
      auth.login,
    );
    scope.delete('/v1/admin/session', { onRequest: [requireAdmin] }, auth.logout);
    scope.get(
      '/v1/admin/me',
      { schema: { response: { 200: AdminMeResponse } }, onRequest: [requireAdmin] },
      auth.me,
    );

    scope.get(
      '/v1/admin/audit-logs',
      {
        schema: { querystring: AdminAuditQuery, response: { 200: AdminAuditResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'audit.view')],
      },
      async (req) => {
        const q = req.query as { cursor?: string; limit: number; action?: string };
        const a = req.admin!;
        const out = await listAudit(pool, {
          organizationId: a.role === 'OPERATOR' ? null : a.organizationId,
          ...q,
        });
        if (out === 'bad-cursor') {
          throw new ProblemError('validation-failed', {
            errors: [{ path: 'cursor', code: 'invalid_format', message: 'bad cursor' }],
          });
        }
        return out;
      },
    );

    scope.get(
      '/v1/admin/users',
      {
        schema: { querystring: AdminUsersQuery, response: { 200: AdminUsersResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'user.manage')],
      },
      users.list,
    );
    scope.post(
      '/v1/admin/users',
      {
        schema: { body: AdminUserCreateRequest, response: { 201: AdminUserCreatedResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'user.manage')],
      },
      users.create,
    );
    scope.patch(
      '/v1/admin/users/:userId',
      {
        schema: {
          params: AdminUserParams,
          body: AdminUserPatchRequest,
          response: { 200: AdminUser },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'user.manage')],
      },
      users.patch,
    );

    scope.get(
      '/v1/admin/regions/:regionCode/reports',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminReportsQuery,
          response: { 200: AdminReportsResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'report.view')],
      },
      reports.list,
    );
    scope.get(
      '/v1/admin/reports/:reportId',
      {
        schema: { params: AdminReportParams, response: { 200: AdminReportDetail } },
        onRequest: [requireAdmin, requirePermission(guard, 'report.view')],
      },
      reports.detail,
    );
    scope.post(
      '/v1/admin/reports/:reportId/transitions',
      {
        schema: {
          params: AdminReportParams,
          body: AdminReportTransitionRequest,
          response: { 200: AdminReportDetail },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'report.transition')],
      },
      reports.transition,
    );
    scope.post(
      '/v1/admin/reports/:reportId/merge',
      {
        schema: {
          params: AdminReportParams,
          body: AdminReportMergeRequest,
          response: { 200: AdminReportDetail },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'report.merge')],
      },
      reports.merge,
    );
    scope.get(
      '/v1/admin/reports/:reportId/photos/:photoId',
      {
        schema: { params: AdminReportPhotoParams },
        onRequest: [requireAdmin, requirePermission(guard, 'report.photo')],
      },
      reports.photo,
    );

    scope.get(
      '/v1/admin/regions/:regionCode/summary',
      {
        schema: { params: AdminRegionParams, response: { 200: AdminRegionSummary } },
        onRequest: [requireAdmin, requirePermission(guard, 'region.view')],
      },
      summaries.summary,
    );

    scope.get(
      '/v1/admin/regions/:regionCode/segments',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminSegmentsQuery,
          response: { 200: AdminSegmentsResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'region.view')],
      },
      segments.segments,
    );

    scope.get(
      '/v1/admin/segments/:segmentId',
      {
        schema: { params: AdminSegmentParams, response: { 200: AdminSegmentDetail } },
        onRequest: [requireAdmin, requirePermission(guard, 'segment.view')],
      },
      segments.detail,
    );

    scope.get(
      '/v1/admin/regions/:regionCode/env-layers',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminEnvLayerQuery,
          response: { 200: AdminEnvLayerResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'env.view')],
      },
      layers.envLayer,
    );
    scope.get(
      '/v1/admin/regions/:regionCode/report-points',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminReportPointsQuery,
          response: { 200: AdminReportPointsResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'report.view')],
      },
      layers.reportPoints,
    );
    scope.get(
      '/v1/admin/regions/:regionCode/places',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminPlacesQuery,
          response: { 200: AdminPlacesResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'region.view')],
      },
      layers.places,
    );
    scope.get(
      '/v1/admin/regions/:regionCode/survey-priorities',
      {
        schema: { params: AdminRegionParams, response: { 200: AdminSurveyResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'region.view')],
      },
      survey.surveyPriorities,
    );
    scope.get(
      '/v1/admin/regions/:regionCode/heat-priorities',
      {
        schema: { params: AdminRegionParams, response: { 200: AdminHeatResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'region.view')],
      },
      heat.heatPriorities,
    );

    const ops = createOpsHandlers({ pool, now, secret: () => config.ADMIN_SESSION_SECRET });
    scope.get(
      '/v1/ops/data-sources',
      {
        schema: { response: { 200: OpsDataSourcesResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'ops.view')],
      },
      ops.dataSources,
    );
    scope.get(
      '/v1/ops/jobs',
      {
        schema: { response: { 200: OpsJobsResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'ops.view')],
      },
      ops.jobs,
    );
    scope.post(
      '/v1/ops/jobs/:jobName/run',
      {
        schema: { params: OpsJobParams, response: { 202: OpsJobRunResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'ops.run')],
      },
      ops.run,
    );
    scope.get(
      '/v1/ops/policies',
      {
        schema: { response: { 200: OpsPoliciesResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'ops.view')],
      },
      ops.policies,
    );
    scope.post(
      '/v1/ops/policies',
      {
        schema: { body: OpsPolicyCreateRequest, response: { 201: OpsPolicyCreatedResponse } },
        onRequest: [requireAdmin, requirePermission(guard, 'policy.create')],
      },
      ops.createPolicy,
    );

    scope.get(
      '/v1/admin/regions/:regionCode/priorities',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminPrioritiesQuery,
          response: { 200: AdminPrioritiesResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'priority.view')],
      },
      priorities.list,
    );

    scope.get(
      '/v1/admin/regions/:regionCode/issues',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminIssuesQuery,
          response: { 200: AdminIssuesResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'segment.view')],
      },
      issues.list,
    );
    scope.get(
      '/v1/admin/issues/:issueId',
      {
        schema: { params: AdminIssueParams, response: { 200: AdminIssueDetail } },
        onRequest: [requireAdmin, requirePermission(guard, 'segment.view')],
      },
      issues.detail,
    );
    scope.post(
      '/v1/admin/issues/:issueId/inspections',
      {
        schema: {
          params: AdminIssueParams,
          body: AdminInspectionRequest,
          response: { 200: AdminIssueDetail },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'inspection.record')],
      },
      issues.inspect,
    );
    scope.post(
      '/v1/admin/issues/:issueId/actions',
      {
        schema: {
          params: AdminIssueParams,
          body: AdminActionCreateRequest,
          response: { 201: AdminIssueDetail },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'action.record')],
      },
      issues.planAction,
    );
    scope.patch(
      '/v1/admin/actions/:actionId',
      {
        schema: {
          params: AdminActionParams,
          body: AdminActionPatchRequest,
          response: { 200: AdminIssueDetail },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'action.record')],
      },
      issues.patchAction,
    );
    scope.get(
      '/v1/admin/regions/:regionCode/actions',
      {
        schema: {
          params: AdminRegionParams,
          querystring: AdminActionsQuery,
          response: { 200: AdminActionsResponse },
        },
        onRequest: [requireAdmin, requirePermission(guard, 'segment.view')],
      },
      issues.listActions,
    );

    scope.get(
      '/v1/admin/invites/:token',
      {
        schema: { params: AdminInviteParams, response: { 200: AdminInviteResponse } },
        onRequest: [rateLimit(LIMITS['API-115-invite'])],
      },
      users.showInvite,
    );
    scope.post(
      '/v1/admin/invites/:token/accept',
      {
        schema: { params: AdminInviteParams, body: AdminInviteAcceptRequest },
        onRequest: [rateLimit(LIMITS['API-115-invite'])],
      },
      users.acceptInvite,
    );
  });
}
