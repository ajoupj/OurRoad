import type { ReportClassifier } from './port.ts';

export const rulesClassifier: ReportClassifier = {
  name: 'rules',
  classify: () => Promise.resolve({ kind: 'HUMAN_REVIEW', model: 'rules', reason: 'rules' }),
};
