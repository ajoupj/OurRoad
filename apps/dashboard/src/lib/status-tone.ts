import type { IssueStatus, ReportAiStatus, ReportStatus } from '@modu/contracts';

export type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger';

const REPORT: Record<ReportStatus, Tone> = {
  RECEIVED: 'info',
  IN_REVIEW: 'warn',
  LINKED: 'ok',
  REJECTED: 'danger',
  DUPLICATE: 'neutral',
};

const ISSUE: Record<IssueStatus, Tone> = {
  OPEN: 'info',
  INSPECTION_PENDING: 'warn',
  CONFIRMED: 'warn',
  NOT_CONFIRMED: 'neutral',
  ACTION_PLANNED: 'warn',
  ACTION_DONE: 'info',
  RECHECK_PENDING: 'info',
  RESOLVED: 'ok',
  REOPENED: 'danger',
};

const AI: Record<ReportAiStatus, Tone> = {
  PENDING: 'neutral',
  CLASSIFIED: 'info',
  UNCERTAIN: 'warn',
  FAILED: 'warn',
};

export const reportTone = (s: ReportStatus): Tone => REPORT[s];
export const issueTone = (s: IssueStatus): Tone => ISSUE[s];
export const aiTone = (s: ReportAiStatus): Tone => AI[s];
export const badge = (tone: Tone) => `badge badge-${tone}`;
