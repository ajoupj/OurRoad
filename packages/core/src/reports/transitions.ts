import type { AdminRole, ReportStatus } from '@modu/contracts';

export type ReportAction = 'START_REVIEW' | 'LINK' | 'REJECT' | 'MERGE' | 'REOPEN';

export interface ReportTransitionRule {
  action: ReportAction;
  from: readonly ReportStatus[];
  to: ReportStatus;
  minRole: 'OFFICER' | 'ADMIN';
  requires: readonly ('final_type' | 'reason' | 'into_report')[];
}

export const REPORT_TRANSITIONS: readonly ReportTransitionRule[] = [
  { action: 'START_REVIEW', from: ['RECEIVED'], to: 'IN_REVIEW', minRole: 'OFFICER', requires: [] },
  {
    action: 'LINK',
    from: ['RECEIVED', 'IN_REVIEW'],
    to: 'LINKED',
    minRole: 'OFFICER',
    requires: ['final_type'],
  },
  {
    action: 'REJECT',
    from: ['RECEIVED', 'IN_REVIEW'],
    to: 'REJECTED',
    minRole: 'OFFICER',
    requires: ['reason'],
  },
  {
    action: 'MERGE',
    from: ['RECEIVED', 'IN_REVIEW'],
    to: 'DUPLICATE',
    minRole: 'OFFICER',
    requires: ['into_report'],
  },
  { action: 'REOPEN', from: ['REJECTED'], to: 'IN_REVIEW', minRole: 'ADMIN', requires: ['reason'] },
];

export const TERMINAL_REPORT_STATUSES: readonly ReportStatus[] = ['LINKED', 'DUPLICATE'];

const ROLE_LEVEL: Record<AdminRole, number> = {
  MUNI_VIEWER: 0,
  FIELD_SURVEYOR: 0,
  MUNI_OFFICER: 1,
  MUNI_ADMIN: 2,
  OPERATOR: 3,
};
const NEED: Record<ReportTransitionRule['minRole'], number> = { OFFICER: 1, ADMIN: 2 };

export type TransitionDecision =
  | { ok: true; rule: ReportTransitionRule }
  | { ok: false; reason: 'invalid-transition' | 'forbidden-role' };

export function decideReportTransition(
  from: ReportStatus,
  to: ReportStatus,
  role: AdminRole,
  via: 'transition' | 'merge' = 'transition',
): TransitionDecision {
  const rule = REPORT_TRANSITIONS.find(
    (r) => r.to === to && r.from.includes(from) && (r.action === 'MERGE') === (via === 'merge'),
  );
  if (!rule) return { ok: false, reason: 'invalid-transition' };
  if (ROLE_LEVEL[role] < NEED[rule.minRole]) return { ok: false, reason: 'forbidden-role' };
  return { ok: true, rule };
}

export const REPORT_REASON_MIN = 5;
export const REPORT_REASON_MAX = 200;
