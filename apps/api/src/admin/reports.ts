import type {
  AdminReportDetail,
  AdminReportItem,
  AdminReportMergeRequest,
  AdminReportsQuery,
  AdminReportTransitionRequest,
  AdminRole,
  IssueStatus,
  ReportAiStatus,
  ReportCategory,
  ReportStatus,
} from '@modu/contracts';
import { ADMIN_NOTE_PREVIEW, DeviceAiHint } from '@modu/contracts';
import { decideReportTransition } from '@modu/core';
import type { Pool } from '@modu/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isoSeconds, ulid } from '../platform/ids.ts';
import { ProblemError } from '../platform/problem.ts';
import type { ReportsDeps } from '../reports/deps.ts';
import { writeAudit, type Queryable } from './audit.ts';
import { denied, ipHashOf, notInScope, type GuardDeps } from './guard.ts';

export interface AdminReportsDeps {
  pool: Pool;
  guard: GuardDeps;
  reports: ReportsDeps | null;
  now: () => Date;
}

const REOPEN_WINDOW_DAYS = 90;
const CLOSED_ISSUE: readonly IssueStatus[] = ['RESOLVED', 'NOT_CONFIRMED'];

const restrictedRole = (role: AdminRole) => role === 'MUNI_VIEWER';

function parseIfMatch(req: FastifyRequest): number {
  const m = /^(?:W\/)?"?(\d{1,9})"?$/.exec(String(req.headers['if-match'] ?? '').trim());
  if (!m) throw new ProblemError('precondition-failed', { detail: 'If-Match required' });
  return Number(m[1]);
}

const encodeCursor = (v: [number, string, string]) =>
  Buffer.from(JSON.stringify(v)).toString('base64url');
function decodeCursor(c: string): [number, string, string] | null {
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 3 &&
      Number.isInteger(v[0]) &&
      /^-?\d+(\.\d+)?$/.test(String(v[1])) &&
      /^\d{1,19}$/.test(String(v[2]))
    ) {
      return [v[0] as number, String(v[1]), String(v[2])];
    }
  } catch {
    /* 무시 */
  }
  return null;
}

const iso = (d: Date) => isoSeconds(d);

export function createAdminReportHandlers(deps: AdminReportsDeps) {
  const { pool, guard, now } = deps;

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

  interface ReportRow {
    id: string;
    region_id: string;
    status: ReportStatus;
    row_version: number;
    edge_group_id: string | null;
    final_type: ReportCategory | null;
    public_id: string;
    public_code: string;
    deleted_at: Date | null;
  }

  async function reportInScope(
    db: Queryable,
    req: FastifyRequest,
    publicId: string,
    forUpdate = false,
  ): Promise<ReportRow> {
    const { rows } = await db.query<ReportRow>(
      `select id, region_id, status, row_version, edge_group_id, final_type, public_id, public_code, deleted_at
         from core.report where public_id = $1 ${forUpdate ? 'for update' : ''}`,
      [publicId],
    );
    const r = rows[0];
    const scope = req.admin!.regionIds;
    if (!r || (scope !== null && !scope.includes(Number(r.region_id)))) {
      return notInScope(guard, req, { type: 'report', id: publicId });
    }
    return r;
  }

  async function list(req: FastifyRequest) {
    const { regionCode } = req.params as { regionCode: string };
    const q = req.query as AdminReportsQuery;
    const regionId = await regionInScope(req, regionCode);
    const params: unknown[] = [regionId];
    const where: string[] = ['r.region_id = $1'];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.status) add('r.status = ?', q.status);
    if (q.ai_status) add('r.ai_status = ?', q.ai_status);
    if (q.category) add('? in (r.ai_category, r.final_type)', q.category);
    if (q.from) add("(r.created_at at time zone 'Asia/Seoul')::date >= ?::date", q.from);
    if (q.to) add("(r.created_at at time zone 'Asia/Seoul')::date <= ?::date", q.to);
    if (q.segment_id) add('eg.public_id = ?', q.segment_id);
    if (q.confidence_lt !== undefined) add('r.ai_confidence < ?', q.confidence_lt);
    if (q.has_note !== undefined) add(`(r.note is not null) = ?`, q.has_note);
    if (q.q) add('r.public_code = ?', q.q);

    const grp =
      q.sort === 'review_first'
        ? `case when r.status in ('RECEIVED','IN_REVIEW') and r.ai_status in ('UNCERTAIN','FAILED') then 0
                when r.status in ('RECEIVED','IN_REVIEW') then 1 else 2 end`
        : '0';
    const key =
      q.sort === 'review_first'
        ? `case when (${grp}) < 2 then extract(epoch from r.created_at) else -extract(epoch from r.created_at) end`
        : '-extract(epoch from r.created_at)';

    const filterWhere = where.join(' and ');
    const countParams = [...params];
    let cursorSql = '';
    if (q.cursor !== undefined) {
      const c = decodeCursor(q.cursor);
      if (!c) {
        throw new ProblemError('validation-failed', {
          errors: [{ path: 'cursor', code: 'invalid_format', message: 'bad cursor' }],
        });
      }
      params.push(c[0], c[1], c[2]);
      const n = params.length;
      cursorSql = `where (grp, k, id) > ($${n - 2}::int, $${n - 1}::numeric, $${n}::bigint)`;
    }
    params.push(q.limit + 1);
    const restricted = restrictedRole(req.admin!.role);
    const { rows } = await pool.query<{
      id: string;
      grp: number;
      k: string;
      public_id: string;
      public_code: string;
      created_at: Date;
      ai_status: ReportAiStatus;
      ai_category: ReportCategory | null;
      ai_confidence: number | null;
      final_type: ReportCategory | null;
      status: ReportStatus;
      segment_id: string | null;
      segment_name: string | null;
      issue_id: string | null;
      location_source: 'GNSS' | 'MAP_PICK';
      accuracy_m: number | null;
      has_note: boolean;
      note_preview: string | null;
      blur_failed: boolean;
      dup_count: number;
      deleted: boolean;
      is_demo: boolean;
    }>(
      `with base as (
         select r.id, (${grp})::int as grp, (${key})::numeric as k, r.public_id, r.public_code, r.created_at,
                r.ai_status, r.ai_category, r.ai_confidence, r.final_type, r.status,
                eg.public_id as segment_id, eg.name as segment_name, si.public_id as issue_id,
                r.location_source, r.accuracy_m, r.note is not null as has_note,
                left(r.note, ${ADMIN_NOTE_PREVIEW}) as note_preview,
                coalesce(p.blur_status = 'FAILED', false) as blur_failed,
                cardinality(r.duplicate_candidate_ids) as dup_count,
                r.deleted_at is not null as deleted, r.is_demo
           from core.report r
           left join core.edge_group eg on eg.id = r.edge_group_id
           left join core.segment_issue si on si.id = r.issue_id
           left join core.report_photo p on p.report_id = r.id
          where ${filterWhere}
       )
       select * from base ${cursorSql} order by grp, k, id limit $${params.length}`,
      params,
    );
    const total = await pool.query<{ n: string }>(
      `select count(*) as n from core.report r left join core.edge_group eg on eg.id = r.edge_group_id
        where ${filterWhere}`,
      countParams,
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const items: AdminReportItem[] = page.map((r) => ({
      report_id: r.public_id,
      public_code: r.public_code,
      created_at: iso(r.created_at),
      ai_status: r.ai_status,
      ai_type: r.ai_category,
      ai_confidence: r.ai_confidence,
      final_type: r.final_type,
      status: r.status,
      segment_id: r.segment_id,
      segment_name: r.segment_name,
      issue_id: r.issue_id,
      location_source: r.location_source,
      accuracy_m: r.accuracy_m,
      has_note: r.has_note,
      note_preview: restricted || r.deleted ? null : r.note_preview,
      blur_failed: r.blur_failed,
      duplicate_candidate_count: r.dup_count,
      deleted: r.deleted,
      is_demo: r.is_demo,
    }));
    return {
      items,
      next_cursor: rows.length > q.limit && last ? encodeCursor([last.grp, last.k, last.id]) : null,
      total_estimate: Number(total.rows[0]!.n),
    };
  }

  async function loadDetail(
    db: Queryable,
    reportId: number,
    role: AdminRole,
  ): Promise<AdminReportDetail> {
    const { rows } = await db.query<{
      public_id: string;
      public_code: string;
      region_code: string;
      created_at: Date;
      observed_at: Date;
      status: ReportStatus;
      final_type: ReportCategory | null;
      lat: number;
      lng: number;
      accuracy_m: number | null;
      location_source: 'GNSS' | 'MAP_PICK';
      segment_id: string | null;
      segment_name: string | null;
      issue_id: string | null;
      issue_status: IssueStatus | null;
      issue_count: number | null;
      note: string | null;
      ai_status: ReportAiStatus;
      ai_category: ReportCategory | null;
      ai_confidence: number | null;
      ai_rationale_ko: string | null;
      ai_model: string | null;
      device_ai_hint: unknown;
      ai_classified_at: Date | null;
      photo_id: string | null;
      blur_status: 'PENDING' | 'BLURRED' | 'FAILED' | null;
      object_key: string | null;
      duplicate_of: string | null;
      candidate_ids: string[];
      device_count: string;
      deleted: boolean;
      is_demo: boolean;
      row_version: number;
    }>(
      `select r.public_id, r.public_code, g.code as region_code, r.created_at, r.observed_at, r.status, r.final_type,
              st_y(r.geom) as lat, st_x(r.geom) as lng, r.accuracy_m, r.location_source,
              eg.public_id as segment_id, eg.name as segment_name,
              si.public_id as issue_id, si.status as issue_status, si.report_count as issue_count,
              r.note, r.ai_status, r.ai_category, r.ai_confidence, r.ai_rationale_ko, r.ai_model, r.ai_classified_at, r.device_ai_hint,
              p.public_id as photo_id, p.blur_status, p.object_key,
              d.public_id as duplicate_of, r.duplicate_candidate_ids::text[] as candidate_ids,
              (select count(*) from core.report x
                 where r.device_id is not null and x.device_id = r.device_id
                   and x.created_at >= r.created_at - interval '30 days') as device_count,
              r.deleted_at is not null as deleted, r.is_demo, r.row_version
         from core.report r
         join core.region g on g.id = r.region_id
         left join core.edge_group eg on eg.id = r.edge_group_id
         left join core.segment_issue si on si.id = r.issue_id
         left join core.report_photo p on p.report_id = r.id
         left join core.report d on d.id = r.duplicate_of
        where r.id = $1`,
      [reportId],
    );
    const r = rows[0]!;
    const transitions = await db.query<{
      from_status: ReportStatus | null;
      to_status: ReportStatus;
      actor_type: 'DEVICE' | 'ADMIN' | 'SYSTEM';
      reason: string | null;
      at: Date;
    }>(
      'select from_status, to_status, actor_type, reason, at from core.report_transition where report_id = $1 order by at, id',
      [reportId],
    );
    const cands = r.candidate_ids.length
      ? (
          await db.query<{
            public_id: string;
            public_code: string;
            created_at: Date;
            status: ReportStatus;
            category: ReportCategory | null;
          }>(
            `select public_id, public_code, created_at, status,
                    coalesce(final_type, case when ai_status = 'CLASSIFIED' then ai_category end) as category
               from core.report where id = any($1::bigint[]) and deleted_at is null order by created_at`,
            [r.candidate_ids],
          )
        ).rows
      : [];
    const restricted = restrictedRole(role);
    const hidePrivate = restricted || r.deleted;
    return {
      report_id: r.public_id,
      public_code: r.public_code,
      region_code: r.region_code,
      created_at: iso(r.created_at),
      observed_at: iso(r.observed_at),
      status: r.status,
      final_type: r.final_type,
      location: { lat: r.lat, lng: r.lng, accuracy_m: r.accuracy_m, source: r.location_source },
      segment: r.segment_id ? { segment_id: r.segment_id, name: r.segment_name } : null,
      issue:
        r.issue_id && r.issue_status
          ? { issue_id: r.issue_id, status: r.issue_status, report_count: r.issue_count ?? 0 }
          : null,
      note: hidePrivate ? null : r.note,
      has_note: r.note !== null,
      photo:
        hidePrivate || !r.photo_id || !r.blur_status
          ? null
          : {
              photo_id: r.photo_id,
              blur_status: r.blur_status,
              viewable: r.blur_status === 'BLURRED' && r.object_key !== null,
            },
      ai: {
        status: r.ai_status,
        category: r.ai_category,
        confidence: r.ai_confidence,
        rationale_ko: r.ai_rationale_ko,
        model: r.ai_model,
        classified_at: r.ai_classified_at ? iso(r.ai_classified_at) : null,
      },
      device_ai_hint: DeviceAiHint.safeParse(r.device_ai_hint).data ?? null,
      transitions: transitions.rows.map((t) => ({
        from: t.from_status,
        to: t.to_status,
        actor_type: t.actor_type,
        reason: t.reason,
        at: iso(t.at),
      })),
      duplicate_of: r.duplicate_of,
      duplicate_candidates: cands.map((c) => ({
        report_id: c.public_id,
        public_code: c.public_code,
        created_at: iso(c.created_at),
        status: c.status,
        category: c.category,
      })),
      device_report_count_30d: Number(r.device_count),
      restricted,
      deleted: r.deleted,
      is_demo: r.is_demo,
      row_version: r.row_version,
    };
  }

  async function detail(req: FastifyRequest) {
    const { reportId } = req.params as { reportId: string };
    const r = await reportInScope(pool, req, reportId);
    return loadDetail(pool, Number(r.id), req.admin!.role);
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

  const unprocessable = (path: string, message: string): never => {
    throw new ProblemError('validation-failed', { errors: [{ path, code: 'custom', message }] });
  };

  async function linkIssue(
    db: Queryable,
    report: ReportRow,
    finalType: ReportCategory,
    issuePublicId: string | null | undefined,
  ): Promise<{ id: number; publicId: string; created: boolean; reopened: boolean }> {
    const t = now();
    if (issuePublicId) {
      const { rows } = await db.query<{ id: string; public_id: string }>(
        `select id, public_id from core.segment_issue
          where public_id = $1 and region_id = $2 and edge_group_id = $3 and category = $4
            and status <> all($5::text[]) for update`,
        [issuePublicId, report.region_id, report.edge_group_id, finalType, CLOSED_ISSUE],
      );
      if (!rows[0]) unprocessable('issue_id', 'issue must be open, same segment and category');
      await db.query(
        'update core.segment_issue set report_count = report_count + 1, row_version = row_version + 1, updated_at = $2 where id = $1',
        [rows[0]!.id, t],
      );
      return {
        id: Number(rows[0]!.id),
        publicId: rows[0]!.public_id,
        created: false,
        reopened: false,
      };
    }
    const open = await db.query<{ id: string; public_id: string }>(
      `select id, public_id from core.segment_issue
        where edge_group_id = $1 and category = $2 and status <> all($3::text[]) for update`,
      [report.edge_group_id, finalType, CLOSED_ISSUE],
    );
    if (open.rows[0]) {
      await db.query(
        'update core.segment_issue set report_count = report_count + 1, row_version = row_version + 1, updated_at = $2 where id = $1',
        [open.rows[0].id, t],
      );
      return {
        id: Number(open.rows[0].id),
        publicId: open.rows[0].public_id,
        created: false,
        reopened: false,
      };
    }
    const recent = await db.query<{ id: string; public_id: string }>(
      `select id, public_id from core.segment_issue
        where edge_group_id = $1 and category = $2 and status = any($3::text[])
          and coalesce(resolved_at, updated_at) >= $4::timestamptz - make_interval(days => $5)
        order by coalesce(resolved_at, updated_at) desc limit 1 for update`,
      [report.edge_group_id, finalType, CLOSED_ISSUE, t, REOPEN_WINDOW_DAYS],
    );
    if (recent.rows[0]) {
      await db.query(
        `update core.segment_issue set status = 'REOPENED', resolved_at = null, report_count = report_count + 1,
                row_version = row_version + 1, updated_at = $2 where id = $1`,
        [recent.rows[0].id, t],
      );
      return {
        id: Number(recent.rows[0].id),
        publicId: recent.rows[0].public_id,
        created: false,
        reopened: true,
      };
    }
    const publicId = `is_${ulid(t.getTime())}`;
    const ins = await db.query<{ id: string }>(
      `insert into core.segment_issue (public_id, region_id, edge_group_id, category, status, report_count, opened_at, created_at, updated_at)
       values ($1, $2, $3, $4, 'OPEN', 1, $5, $5, $5) returning id`,
      [publicId, report.region_id, report.edge_group_id, finalType, t],
    );
    return { id: Number(ins.rows[0]!.id), publicId, created: true, reopened: false };
  }

  async function transition(req: FastifyRequest) {
    const { reportId } = req.params as { reportId: string };
    const body = req.body as AdminReportTransitionRequest;
    const a = req.admin!;
    const version = parseIfMatch(req);
    const t = now();
    const result = await inTx(async (db) => {
      const r = await reportInScope(db, req, reportId, true);
      if (r.row_version !== version) throw new ProblemError('precondition-failed');
      if (r.deleted_at && body.to === 'LINKED') {
        throw new ProblemError('invalid-transition', { detail: 'report deleted by reporter' });
      }
      const d = decideReportTransition(r.status, body.to, a.role);
      if (!d.ok) {
        if (d.reason === 'forbidden-role') {
          await denied(guard, req, 'role', { type: 'report', id: reportId }, { to: body.to });
          throw new ProblemError('forbidden-role');
        }
        throw new ProblemError('invalid-transition', { detail: `${r.status} -> ${body.to}` });
      }
      if (d.rule.requires.includes('final_type') && !body.final_type) {
        unprocessable('final_type', 'final_type required');
      }
      if (d.rule.requires.includes('reason') && !body.reason) {
        unprocessable('reason', 'reason required');
      }
      let issue: Awaited<ReturnType<typeof linkIssue>> | null = null;
      if (d.rule.action === 'LINK') {
        if (!r.edge_group_id) unprocessable('segment', 'report has no matched segment');
        issue = await linkIssue(db, r, body.final_type!, body.issue_id);
      }
      await db.query(
        `update core.report set status = $2, final_type = coalesce($3, final_type), issue_id = coalesce($4, issue_id),
                row_version = row_version + 1, updated_at = $5
          where id = $1`,
        [r.id, d.rule.to, d.rule.action === 'LINK' ? body.final_type : null, issue?.id ?? null, t],
      );
      await db.query(
        `insert into core.report_transition (report_id, from_status, to_status, actor_type, actor_id, reason, at, created_at)
         values ($1, $2, $3, 'ADMIN', $4, $5, $6, $6)`,
        [r.id, r.status, d.rule.to, a.id, body.reason ?? null, t],
      );
      await writeAudit(db, {
        actor: { id: a.id, role: a.role },
        action: 'REPORT_TRANSITION',
        targetType: 'report',
        targetId: r.public_id,
        summary: {
          before: { status: r.status, final_type: r.final_type },
          after: {
            status: d.rule.to,
            final_type: d.rule.action === 'LINK' ? body.final_type : r.final_type,
          },
          ...(issue
            ? {
                issue: issue.publicId,
                issue_created: issue.created,
                issue_reopened: issue.reopened,
              }
            : {}),
          with_reason: Boolean(body.reason),
        },
        ipHash: ipHashOf(guard.secret, req.ip),
        requestId: req.id,
      });
      return loadDetail(db, Number(r.id), a.role);
    });
    return result;
  }

  async function merge(req: FastifyRequest) {
    const { reportId } = req.params as { reportId: string };
    const body = req.body as AdminReportMergeRequest;
    const a = req.admin!;
    const version = parseIfMatch(req);
    const t = now();
    return inTx(async (db) => {
      const r = await reportInScope(db, req, reportId, true);
      if (r.row_version !== version) throw new ProblemError('precondition-failed');
      const d = decideReportTransition(r.status, 'DUPLICATE', a.role, 'merge');
      if (!d.ok) {
        if (d.reason === 'forbidden-role') {
          await denied(guard, req, 'role', { type: 'report', id: reportId }, { to: 'DUPLICATE' });
          throw new ProblemError('forbidden-role');
        }
        throw new ProblemError('invalid-transition', { detail: `${r.status} -> DUPLICATE` });
      }
      if (body.into_report_id === reportId)
        unprocessable('into_report_id', 'cannot merge into itself');
      const into = await reportInScope(db, req, body.into_report_id);
      if (into.region_id !== r.region_id) {
        return notInScope(guard, req, { type: 'report', id: body.into_report_id });
      }
      if (!r.edge_group_id || into.edge_group_id !== r.edge_group_id) {
        unprocessable('into_report_id', 'must be on the same segment');
      }
      if (into.status === 'DUPLICATE')
        unprocessable('into_report_id', 'target is a duplicate itself');
      await db.query(
        `update core.report set status = 'DUPLICATE', duplicate_of = $2, row_version = row_version + 1, updated_at = $3
          where id = $1`,
        [r.id, into.id, t],
      );
      await db.query(
        `insert into core.report_transition (report_id, from_status, to_status, actor_type, actor_id, reason, at, created_at)
         values ($1, $2, 'DUPLICATE', 'ADMIN', $3, $4, $5, $5)`,
        [r.id, r.status, a.id, `→ ${into.public_code}`, t],
      );
      await writeAudit(db, {
        actor: { id: a.id, role: a.role },
        action: 'REPORT_MERGED',
        targetType: 'report',
        targetId: r.public_id,
        summary: { before: { status: r.status }, into: into.public_id },
        ipHash: ipHashOf(guard.secret, req.ip),
        requestId: req.id,
      });
      return loadDetail(db, Number(r.id), a.role);
    });
  }

  async function photo(req: FastifyRequest, reply: FastifyReply) {
    const { reportId, photoId } = req.params as { reportId: string; photoId: string };
    const a = req.admin!;
    const r = await reportInScope(pool, req, reportId);
    if (!deps.reports) throw new ProblemError('not-ready');
    const { rows } = await pool.query<{ object_key: string | null; blur_status: string }>(
      'select object_key, blur_status from core.report_photo where report_id = $1 and public_id = $2',
      [r.id, photoId],
    );
    const p = rows[0];
    if (!p || r.deleted_at || p.blur_status !== 'BLURRED' || !p.object_key) {
      throw new ProblemError('not-found');
    }
    const body = await deps.reports.store.get(deps.reports.buckets.reports, p.object_key);
    if (!body) throw new ProblemError('not-found');
    await writeAudit(pool, {
      actor: { id: a.id, role: a.role },
      action: 'PHOTO_VIEW',
      targetType: 'report_photo',
      targetId: photoId,
      summary: { report: r.public_id },
      ipHash: ipHashOf(guard.secret, req.ip),
      requestId: req.id,
    });
    return reply
      .header('cache-control', 'private, no-store')
      .header('content-disposition', 'inline')
      .type('image/jpeg')
      .send(body);
  }

  return { list, detail, transition, merge, photo };
}
