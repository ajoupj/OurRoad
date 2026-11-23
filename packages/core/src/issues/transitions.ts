import type { InspectionResult, IssueStatus, RecheckResult } from '@modu/contracts';

export type IssueAction =
  | 'ASSIGN_INSPECTION'
  | 'INSPECT_DEFECT'
  | 'INSPECT_NO_DEFECT'
  | 'PLAN_ACTION'
  | 'COMPLETE_ACTION'
  | 'RECHECK_PASSED'
  | 'RECHECK_FAILED'
  | 'REPLAN';

export interface IssueTransitionRule {
  action: IssueAction;
  from: readonly IssueStatus[];
  to: IssueStatus;
}

export const ISSUE_TRANSITIONS: readonly IssueTransitionRule[] = [
  { action: 'ASSIGN_INSPECTION', from: ['OPEN'], to: 'INSPECTION_PENDING' },
  { action: 'INSPECT_DEFECT', from: ['OPEN', 'INSPECTION_PENDING'], to: 'CONFIRMED' },
  { action: 'INSPECT_NO_DEFECT', from: ['OPEN', 'INSPECTION_PENDING'], to: 'NOT_CONFIRMED' },
  { action: 'PLAN_ACTION', from: ['CONFIRMED'], to: 'ACTION_PLANNED' },
  { action: 'COMPLETE_ACTION', from: ['ACTION_PLANNED'], to: 'ACTION_DONE' },
  { action: 'RECHECK_PASSED', from: ['RECHECK_PENDING'], to: 'RESOLVED' },
  { action: 'RECHECK_FAILED', from: ['RECHECK_PENDING'], to: 'REOPENED' },
  { action: 'REPLAN', from: ['REOPENED'], to: 'ACTION_PLANNED' },
];

export const AUTO_AFTER_ACTION_DONE: IssueStatus = 'RECHECK_PENDING';

export type IssueDecision =
  { ok: true; rule: IssueTransitionRule } | { ok: false; reason: 'invalid-transition' };

function find(action: IssueAction, from: IssueStatus): IssueDecision {
  const rule = ISSUE_TRANSITIONS.find((r) => r.action === action && r.from.includes(from));
  return rule ? { ok: true, rule } : { ok: false, reason: 'invalid-transition' };
}

export function decideInspection(from: IssueStatus, result: InspectionResult): IssueDecision {
  if (result === 'DEFECT_CONFIRMED') return find('INSPECT_DEFECT', from);
  if (result === 'NO_DEFECT') return find('INSPECT_NO_DEFECT', from);
  if (from === 'INSPECTION_PENDING') {
    return {
      ok: true,
      rule: { action: 'ASSIGN_INSPECTION', from: ['INSPECTION_PENDING'], to: 'INSPECTION_PENDING' },
    };
  }
  return find('ASSIGN_INSPECTION', from);
}

export function decidePlanAction(from: IssueStatus): IssueDecision {
  return from === 'REOPENED' ? find('REPLAN', from) : find('PLAN_ACTION', from);
}

export function decideCompleteAction(from: IssueStatus): IssueDecision {
  return find('COMPLETE_ACTION', from);
}

export function decideRecheck(from: IssueStatus, result: RecheckResult): IssueDecision {
  return find(result === 'PASSED' ? 'RECHECK_PASSED' : 'RECHECK_FAILED', from);
}

export const RECHECK_DEFAULT_DAYS = 14;
