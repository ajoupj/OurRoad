import type {
  ActionType,
  AdminAction,
  AdminActionCreateRequest,
  AdminActionPatchRequest,
  AdminInspectionRequest,
  AdminIssueDetail,
  EvidenceAttribute,
  EvidenceStatus,
  InspectionResult,
  IssueStatus,
  RecheckResult,
  ReportCategory,
  ReportStatus,
} from '@modu/contracts';
import {
  AUTO_AFTER_ACTION_DONE,
  decideCompleteAction,
  decideInspection,
  decidePlanAction,
  decideRecheck,
  evidenceFromInspection,
  koreaToday,
  RECHECK_DEFAULT_DAYS,
  resolutionEvidence,
  type EvidenceDraft,
  type InspectionMeasurements,
} from '@modu/core';
import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isoSeconds, ulid } from '../platform/ids.ts';
import { ProblemError } from '../platform/problem.ts';
import { loadRoutingPolicy, PolicyUnavailableError } from '../routing/policy.ts';
import { writeAudit, type Queryable } from './audit.ts';
import { recomputePriorities } from '../priority/recompute.ts';
import { denied, ipHashOf, notInScope, type GuardDeps } from './guard.ts';

export interface AdminIssuesDeps {
  pool: Pool;
  guard: GuardDeps;
  now: () => Date;
}

interface IssueRow {
  id: string;
  public_id: string;
  region_id: string;
  region_code: string;
  edge_group_id: string;
  segment_id: string;
  segment_name: string | null;
  category: ReportCategory;
  status: IssueStatus;
  report_count: number;
  opened_at: Date;
  resolved_at: Date | null;
  row_version: number;
  is_demo: boolean;
}

const ISSUE_SELECT = `
  select si.id, si.public_id, si.region_id, g.code as region_code, si.edge_group_id, eg.public_id as segment_id,
         eg.name as segment_name, si.category, si.status, si.report_count, si.opened_at, si.resolved_at,
         si.row_version, si.is_demo
    from core.segment_issue si
    join core.region g on g.id = si.region_id
    join core.edge_group eg on eg.id = si.edge_group_id`;

const ACTION_SELECT = `
  select a.id, a.public_id, si.public_id as issue_id, a.action_type, a.description, a.planned_at::text as planned_at,
         a.done_at::text as done_at, a.recheck_due_at::text as recheck_due_at, a.recheck_at::text as recheck_at,
         a.recheck_result, eg.name as segment_name, si.category, si.status as issue_status, a.row_version,
         si.region_id
    from core.improvement_action a
    join core.segment_issue si on si.id = a.issue_id
    join core.edge_group eg on eg.id = si.edge_group_id`;

interface ActionRow {
  id: string;
  public_id: string;
  issue_id: string;
  action_type: ActionType;
  description: string;
  planned_at: string;
  done_at: string | null;
  recheck_due_at: string;
  recheck_at: string | null;
  recheck_result: RecheckResult | null;
  segment_name: string | null;
  category: ReportCategory;
  issue_status: IssueStatus;
  row_version: number;
  region_id: string;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function createAdminIssueHandlers(deps: AdminIssuesDeps) {
  const { pool, guard, now } = deps;

  const toAction = (r: ActionRow, today: string): AdminAction => ({
    action_id: r.public_id,
    issue_id: r.issue_id,
    action_type: r.action_type,
    description: r.description,
    planned_at: r.planned_at,
    done_at: r.done_at,
    recheck_due_at: r.recheck_due_at,
    recheck_at: r.recheck_at,
    recheck_result: r.recheck_result,
    overdue: r.recheck_result === null && r.recheck_due_at < today,
    segment_name: r.segment_name,
    category: r.category,
    issue_status: r.issue_status,
    row_version: r.row_version,
  });

  async function regionInScope(req: FastifyRequest, code: string): Promise<number> {
    const { rows } = await pool.query<{ id: string }>(
      'select id from core.region where code = $1',
      [code],
    );
    const id = rows[0] ? Number(rows[0].id) : null;
    const scope = req.admin!.regionIds;
    if (id === null || (scope !== null && !scope.includes(id))) {
      return notInScope(guard, req, { type: 'region', id: code });
    }
    return id;
  }

  async function issueInScope(
    db: Queryable,
    req: FastifyRequest,
    publicId: string,
    forUpdate = false,
  ): Promise<IssueRow> {
    const { rows } = await db.query<IssueRow>(
      `${ISSUE_SELECT} where si.public_id = $1 ${forUpdate ? 'for update of si' : ''}`,
      [publicId],
    );
    const r = rows[0];
    const scope = req.admin!.regionIds;
    if (!r || (scope !== null && !scope.includes(Number(r.region_id)))) {
      return notInScope(guard, req, { type: 'segment_issue', id: publicId });
    }
    return r;
  }

  async function inTx<T>(fn: (db: Queryable) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const out = await fn(client);
      await client.query('commit');
      return out;
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async function refreshFlags(): Promise<void> {
    await pool
      .query('refresh materialized view concurrently core.mv_edge_constraint_flags')
      .catch(() =>
        pool
          .query('refresh materialized view core.mv_edge_constraint_flags')
          .catch(() => undefined),
      );
  }

  async function recomputeIssueSegment(issuePublicId: string): Promise<void> {
    try {
      const { rows } = await pool.query<{ region_id: string; edge_group_id: string }>(
        'select region_id, edge_group_id from core.segment_issue where public_id = $1',
        [issuePublicId],
      );
      const r = rows[0];
      if (r) {
        await recomputePriorities(pool, Number(r.region_id), {
          now: now(),
          only: [Number(r.edge_group_id)],
        });
      }
    } catch {
      /* 무시 */
    }
  }

  async function thresholds(db: Queryable) {
    try {
      const p = await loadRoutingPolicy(db);
      return { version: p.version, t: p.eval.thresholds };
    } catch (e) {
      if (e instanceof PolicyUnavailableError) throw new ProblemError('maintenance');
      throw e;
    }
  }

  async function writeEvidence(
    db: Queryable,
    issue: IssueRow,
    drafts: EvidenceDraft[],
    sourceRef: string,
    observedOn: string,
    policyVersion: string,
  ): Promise<{ edgeId: number; attribute: EvidenceAttribute; id: number }[]> {
    if (drafts.length === 0) return [];
    const edges = await db.query<{ id: string }>(
      'select id from core.ped_edge where edge_group_id = $1 order by id',
      [issue.edge_group_id],
    );
    const out: { edgeId: number; attribute: EvidenceAttribute; id: number }[] = [];
    for (const e of edges.rows) {
      for (const d of drafts) {
        const ins = await db.query<{ id: string }>(
          `insert into core.edge_attribute_evidence
             (edge_id, attribute, value_num, value_text, status, source_type, source_ref, observed_at, verified_at,
              valid_until, confidence, policy_version, is_demo)
           values ($1, $2, $3, $4, $5, 'INSPECTION', $6, $7, $7, $8, 'HIGH', $9, $10) returning id`,
          [
            e.id,
            d.attribute,
            d.valueNum,
            d.valueText,
            d.status,
            sourceRef,
            observedOn,
            d.validUntil,
            policyVersion,
            issue.is_demo,
          ],
        );
        out.push({ edgeId: Number(e.id), attribute: d.attribute, id: Number(ins.rows[0]!.id) });
      }
    }
    return out;
  }

  const measurementProblem = (field: string): never => {
    throw new ProblemError('validation-failed', {
      errors: [{ path: `measurements.${field}`, code: 'custom', message: 'measurement required' }],
    });
  };

  async function bumpIssue(db: Queryable, issue: IssueRow, to: IssueStatus, extra = '') {
    await db.query(
      `update core.segment_issue set status = $2, row_version = row_version + 1, updated_at = $3 ${extra}
        where id = $1`,
      [issue.id, to, now()],
    );
  }

  async function loadDetail(db: Queryable, issue: IssueRow): Promise<AdminIssueDetail> {
    const today = koreaToday(now());
    const insp = await db.query<{
      inspected_at: Date;
      result: InspectionResult;
      defect_category: ReportCategory | null;
      severity: number | null;
      measurements: InspectionMeasurements;
      note: string | null;
    }>(
      'select inspected_at, result, defect_category, severity, measurements, note from core.inspection where issue_id = $1 order by inspected_at, id',
      [issue.id],
    );
    const actions = await db.query<ActionRow>(
      `${ACTION_SELECT} where a.issue_id = $1 order by a.id`,
      [issue.id],
    );
    const evidence = await db.query<{
      attribute: EvidenceAttribute;
      status: EvidenceStatus;
      value_num: number | null;
      value_text: string | null;
      observed_at: string;
      valid_until: string | null;
      active: boolean;
    }>(
      `select e.attribute, e.status, e.value_num, e.value_text, e.observed_at::text as observed_at,
                e.valid_until::text as valid_until, e.superseded_by is null as active
           from core.edge_attribute_evidence e
          where e.source_type = 'INSPECTION'
            and (e.source_ref in (select 'inspection:' || i.id from core.inspection i where i.issue_id = $1)
                 or e.source_ref in (select 'recheck:' || a.public_id from core.improvement_action a where a.issue_id = $1))
          order by e.id`,
      [issue.id],
    );
    const reports = await db.query<{
      public_id: string;
      public_code: string;
      status: ReportStatus;
    }>(
      'select public_id, public_code, status from core.report where issue_id = $1 order by created_at',
      [issue.id],
    );
    return {
      issue_id: issue.public_id,
      segment_id: issue.segment_id,
      segment_name: issue.segment_name,
      category: issue.category,
      status: issue.status,
      report_count: issue.report_count,
      opened_at: isoSeconds(issue.opened_at),
      is_demo: issue.is_demo,
      region_code: issue.region_code,
      resolved_at: issue.resolved_at ? isoSeconds(issue.resolved_at) : null,
      row_version: issue.row_version,
      inspections: insp.rows.map((i) => ({
        inspected_at: isoSeconds(i.inspected_at),
        result: i.result,
        defect_category: i.defect_category,
        severity: i.severity,
        measurements: i.measurements,
        note: i.note,
      })),
      actions: actions.rows.map((a) => toAction(a, today)),
      evidence: evidence.rows,
      reports: reports.rows.map((r) => ({
        report_id: r.public_id,
        public_code: r.public_code,
        status: r.status,
      })),
    };
  }

  async function detail(req: FastifyRequest) {
    const { issueId } = req.params as { issueId: string };
    return loadDetail(pool, await issueInScope(pool, req, issueId));
  }

  async function list(req: FastifyRequest) {
    const { regionCode } = req.params as { regionCode: string };
    const q = req.query as { status?: IssueStatus; limit: number };
    const regionId = await regionInScope(req, regionCode);
    const { rows } = await pool.query<IssueRow>(
      `${ISSUE_SELECT} where si.region_id = $1 ${q.status ? 'and si.status = $3' : ''}
        order by si.opened_at desc, si.id desc limit $2`,
      q.status ? [regionId, q.limit, q.status] : [regionId, q.limit],
    );
    return {
      items: rows.map((r) => ({
        issue_id: r.public_id,
        segment_id: r.segment_id,
        segment_name: r.segment_name,
        category: r.category,
        status: r.status,
        report_count: r.report_count,
        opened_at: isoSeconds(r.opened_at),
        is_demo: r.is_demo,
      })),
    };
  }

  async function listActions(req: FastifyRequest) {
    const { regionCode } = req.params as { regionCode: string };
    const q = req.query as { open_only: 'true' | 'false'; limit: number };
    const regionId = await regionInScope(req, regionCode);
    const today = koreaToday(now());
    const { rows } = await pool.query<ActionRow>(
      `${ACTION_SELECT} where si.region_id = $1 ${q.open_only === 'true' ? 'and a.recheck_result is null' : ''}
        order by (a.recheck_result is null and a.recheck_due_at < $3::date) desc, a.recheck_due_at, a.id
        limit $2`,
      [regionId, q.limit, today],
    );
    return { items: rows.map((r) => toAction(r, today)) };
  }

  async function inspect(req: FastifyRequest) {
    const { issueId } = req.params as { issueId: string };
    const body = req.body as AdminInspectionRequest;
    const a = req.admin!;
    if (a.role === 'FIELD_SURVEYOR' && body.result === 'DEFECT_CONFIRMED') {
      await denied(
        guard,
        req,
        'role',
        { type: 'segment_issue', id: issueId },
        { result: body.result },
      );
      throw new ProblemError('forbidden-role');
    }
    const t = now();
    const out = await inTx(async (db) => {
      const issue = await issueInScope(db, req, issueId, true);
      const d = decideInspection(issue.status, body.result);
      if (!d.ok)
        throw new ProblemError('invalid-transition', {
          detail: `${issue.status} + ${body.result}`,
        });
      let drafts: EvidenceDraft[] = [];
      const policy = await thresholds(db);
      if (body.result !== 'NEEDS_RECHECK') {
        const r = evidenceFromInspection(
          {
            category: body.defect_category ?? issue.category,
            result: body.result,
            severity: body.severity ?? null,
            measurements: body.measurements,
            attribute: body.attribute ?? null,
            constructionUntil: body.construction_until ?? null,
          },
          policy.t,
        );
        if (!r.ok) measurementProblem(r.field);
        else drafts = r.drafts;
      }
      const ins = await db.query<{ id: string }>(
        `insert into core.inspection (issue_id, inspector_id, inspected_at, result, defect_category, severity, measurements, note, is_demo)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [
          issue.id,
          a.id,
          body.inspected_at,
          body.result,
          body.defect_category ?? (body.result === 'DEFECT_CONFIRMED' ? issue.category : null),
          body.severity ?? null,
          JSON.stringify(body.measurements),
          body.note ?? null,
          issue.is_demo,
        ],
      );
      const inspectionId = ins.rows[0]!.id;
      const written = await writeEvidence(
        db,
        issue,
        drafts,
        `inspection:${inspectionId}`,
        koreaToday(new Date(body.inspected_at)),
        policy.version,
      );
      await bumpIssue(
        db,
        issue,
        d.rule.to,
        body.result === 'DEFECT_CONFIRMED' ? ', verified = true' : '',
      );
      await writeAudit(db, {
        actor: { id: a.id, role: a.role },
        action: 'ISSUE_INSPECTED',
        targetType: 'segment_issue',
        targetId: issue.public_id,
        summary: {
          result: body.result,
          before: { status: issue.status },
          after: { status: d.rule.to },
          evidence: drafts.map((x) => ({ attribute: x.attribute, status: x.status })),
          evidence_rows: written.length,
        },
        ipHash: ipHashOf(guard.secret, req.ip),
        requestId: req.id,
      });
      const fresh = (await db.query<IssueRow>(`${ISSUE_SELECT} where si.id = $1`, [issue.id]))
        .rows[0]!;
      return { detail: await loadDetail(db, fresh), wroteEvidence: written.length > 0, at: t };
    });
    if (out.wroteEvidence) await refreshFlags();
    await recomputeIssueSegment(out.detail.issue_id);
    return out.detail;
  }

  async function planAction(req: FastifyRequest, reply: FastifyReply) {
    const { issueId } = req.params as { issueId: string };
    const body = req.body as AdminActionCreateRequest;
    const a = req.admin!;
    const due = body.recheck_due_at ?? addDays(body.planned_at, RECHECK_DEFAULT_DAYS);
    if (due < body.planned_at) {
      throw new ProblemError('validation-failed', {
        errors: [
          { path: 'recheck_due_at', code: 'custom', message: 'must be on or after planned_at' },
        ],
      });
    }
    const detail = await inTx(async (db) => {
      const issue = await issueInScope(db, req, issueId, true);
      const d = decidePlanAction(issue.status);
      if (!d.ok)
        throw new ProblemError('invalid-transition', {
          detail: `${issue.status} -> ACTION_PLANNED`,
        });
      const publicId = `ac_${ulid(now().getTime())}`;
      await db.query(
        `insert into core.improvement_action (public_id, issue_id, action_type, description, planned_at, recheck_due_at, actor_id, is_demo)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          publicId,
          issue.id,
          body.action_type,
          body.description,
          body.planned_at,
          due,
          a.id,
          issue.is_demo,
        ],
      );
      await bumpIssue(db, issue, d.rule.to);
      await writeAudit(db, {
        actor: { id: a.id, role: a.role },
        action: 'ACTION_PLANNED',
        targetType: 'segment_issue',
        targetId: issue.public_id,
        summary: {
          action: publicId,
          action_type: body.action_type,
          before: { status: issue.status },
          after: { status: d.rule.to },
          recheck_due_at: due,
        },
        ipHash: ipHashOf(guard.secret, req.ip),
        requestId: req.id,
      });
      const fresh = (await db.query<IssueRow>(`${ISSUE_SELECT} where si.id = $1`, [issue.id]))
        .rows[0]!;
      return loadDetail(db, fresh);
    });
    await recomputeIssueSegment(detail.issue_id);
    return reply.code(201).send(detail);
  }

  async function patchAction(req: FastifyRequest) {
    const { actionId } = req.params as { actionId: string };
    const body = req.body as AdminActionPatchRequest;
    const a = req.admin!;
    const m = /^(?:W\/)?"?(\d{1,9})"?$/.exec(String(req.headers['if-match'] ?? '').trim());
    if (!m) throw new ProblemError('precondition-failed', { detail: 'If-Match required' });
    let wroteEvidence = false;
    const detail = await inTx(async (db) => {
      const found = await db.query<ActionRow>(
        `${ACTION_SELECT} where a.public_id = $1 for update of a`,
        [actionId],
      );
      const act = found.rows[0];
      const scope = a.regionIds;
      if (!act || (scope !== null && !scope.includes(Number(act.region_id)))) {
        return notInScope(guard, req, { type: 'improvement_action', id: actionId });
      }
      if (act.row_version !== Number(m[1])) throw new ProblemError('precondition-failed');
      let issue = await issueInScope(db, req, act.issue_id, true);
      const before = issue.status;
      const today = koreaToday(now());

      if (body.done_at !== undefined) {
        const d = decideCompleteAction(issue.status);
        if (!d.ok || act.done_at) {
          throw new ProblemError('invalid-transition', {
            detail: `${issue.status} -> ACTION_DONE`,
          });
        }
        await db.query(
          'update core.improvement_action set done_at = $2, row_version = row_version + 1, updated_at = $3 where id = $1',
          [act.id, body.done_at, now()],
        );
        await bumpIssue(db, issue, AUTO_AFTER_ACTION_DONE);
        issue = { ...issue, status: AUTO_AFTER_ACTION_DONE };
      }

      if (body.recheck_result !== undefined) {
        const d = decideRecheck(issue.status, body.recheck_result);
        if (!d.ok)
          throw new ProblemError('invalid-transition', {
            detail: `${issue.status} + ${body.recheck_result}`,
          });
        const recheckOn = body.recheck_at ?? today;
        if (body.recheck_result === 'PASSED') {
          const active = await db.query<{
            id: string;
            edge_id: string;
            attribute: EvidenceAttribute;
          }>(
            `select e.id, e.edge_id, e.attribute from core.edge_attribute_evidence e
              where e.source_type = 'INSPECTION' and e.status = 'CONFIRMED_VIOLATION' and e.superseded_by is null
                and e.source_ref in (select 'inspection:' || i.id from core.inspection i where i.issue_id = $1)
              order by e.id`,
            [issue.id],
          );
          const attrs = [...new Set(active.rows.map((r) => r.attribute))];
          const policy = await thresholds(db);
          const drafts: EvidenceDraft[] = [];
          for (const attr of attrs) {
            const r = resolutionEvidence(attr, body.measurements ?? {}, policy.t);
            if (!r.ok) measurementProblem(r.field);
            else drafts.push(...r.drafts);
          }
          const written = await writeEvidence(
            db,
            issue,
            drafts,
            `recheck:${act.public_id}`,
            recheckOn,
            policy.version,
          );
          for (const old of active.rows) {
            const repl = written.find(
              (w) => w.edgeId === Number(old.edge_id) && w.attribute === old.attribute,
            );
            if (repl) {
              await db.query(
                'update core.edge_attribute_evidence set superseded_by = $2 where id = $1',
                [old.id, repl.id],
              );
            }
          }
          wroteEvidence = written.length > 0;
          await bumpIssue(db, issue, 'RESOLVED', ', resolved_at = now()');
        } else {
          await bumpIssue(db, issue, 'REOPENED', ', resolved_at = null');
        }
        await db.query(
          `update core.improvement_action set recheck_result = $2, recheck_at = $3, row_version = row_version + 1, updated_at = $4
            where id = $1`,
          [act.id, body.recheck_result, recheckOn, now()],
        );
        issue = { ...issue, status: d.rule.to };
      }

      await writeAudit(db, {
        actor: { id: a.id, role: a.role },
        action: 'ACTION_UPDATED',
        targetType: 'improvement_action',
        targetId: act.public_id,
        summary: {
          issue: act.issue_id,
          before: { status: before },
          after: { status: issue.status },
          ...(body.done_at ? { done_at: body.done_at } : {}),
          ...(body.recheck_result ? { recheck_result: body.recheck_result } : {}),
        },
        ipHash: ipHashOf(guard.secret, req.ip),
        requestId: req.id,
      });
      const fresh = (
        await db.query<IssueRow>(`${ISSUE_SELECT} where si.public_id = $1`, [act.issue_id])
      ).rows[0]!;
      return loadDetail(db, fresh);
    });
    if (wroteEvidence) await refreshFlags();
    await recomputeIssueSegment(detail.issue_id);
    return detail;
  }

  return { list, detail, listActions, inspect, planAction, patchAction };
}
