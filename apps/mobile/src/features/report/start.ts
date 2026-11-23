import type { ReportCategory, ReportStatus, IssueStatus } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { router } from 'expo-router';
import { reportDraft } from './draft.ts';

export function startReport(): void {
  reportDraft.reset();
  router.push('/report/camera');
}

export const categoryLabel = (c: ReportCategory): string => t(`report.category.${c}` as CopyKey);
export const statusLabel = (s: ReportStatus): string => t(`report.status.${s}` as CopyKey);
export function issueLabel(s: IssueStatus | null): string | null {
  const key = `report.issue.${s}`;
  return s &&
    ['INSPECTION_PENDING', 'CONFIRMED', 'ACTION_DONE', 'RECHECK_PENDING', 'RESOLVED'].includes(s)
    ? t(key as CopyKey)
    : null;
}

export const spellCode = (code: string): string => code.replace(/-/g, '').split('').join(', ');

export const shortDate = (iso: string): string => {
  const [, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${m}월 ${d}일`;
};
