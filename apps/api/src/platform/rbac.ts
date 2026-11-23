import type { AdminRole } from '@modu/contracts';

export type Grant = 'yes' | 'cond' | 'no';
export const ROLE_COLUMNS = [
  'OPERATOR',
  'MUNI_ADMIN',
  'MUNI_OFFICER',
  'FIELD_SURVEYOR',
  'MUNI_VIEWER',
] as const satisfies readonly AdminRole[];

type Row = { label: string; apis: string; grants: Record<AdminRole, Grant> };

const g = (o: Grant, a: Grant, m: Grant, f: Grant, v: Grant): Record<AdminRole, Grant> => ({
  OPERATOR: o,
  MUNI_ADMIN: a,
  MUNI_OFFICER: m,
  FIELD_SURVEYOR: f,
  MUNI_VIEWER: v,
});

export const PERMISSIONS = {
  'region.view': {
    label: '지역 요약·지도 조회',
    apis: 'API-102, API-113, API-124',
    grants: g('yes', 'yes', 'yes', 'yes', 'yes'),
  },
  'segment.view': {
    label: '구간 상세 조회',
    apis: 'API-103',
    grants: g('yes', 'yes', 'yes', 'yes', 'yes'),
  },
  'priority.view': {
    label: '우선순위 조회',
    apis: 'API-104',
    grants: g('yes', 'yes', 'yes', 'no', 'yes'),
  },
  'env.view': {
    label: '환경 레이어 조회',
    apis: 'API-111',
    grants: g('yes', 'yes', 'yes', 'yes', 'yes'),
  },
  'report.view': {
    label: '신고 목록·상세 조회',
    apis: 'API-105, API-106',
    grants: g('yes', 'yes', 'yes', 'no', 'yes'),
  },
  'report.photo': {
    label: '신고 사진 열람',
    apis: 'API-118(감사 기록)',
    grants: g('yes', 'yes', 'yes', 'no', 'no'),
  },
  'report.transition': {
    label: '신고 상태 전이(확정·연결·반려)',
    apis: 'API-107',
    grants: g('yes', 'yes', 'yes', 'no', 'no'),
  },
  'report.merge': {
    label: '신고 병합',
    apis: 'API-108',
    grants: g('yes', 'yes', 'yes', 'no', 'no'),
  },
  'inspection.record': {
    label: '현장 확인 기록',
    apis: 'API-109',
    grants: g('yes', 'yes', 'yes', 'cond', 'no'),
  },
  'action.record': {
    label: '조치·재확인 기록',
    apis: 'API-110',
    grants: g('yes', 'yes', 'yes', 'no', 'no'),
  },
  'survey.import': {
    label: '현장 조사 가져오기·입력',
    apis: 'API-112',
    grants: g('yes', 'yes', 'yes', 'yes', 'no'),
  },
  'user.manage': {
    label: '사용자 조회·초대·역할 변경',
    apis: 'API-115',
    grants: g('yes', 'cond', 'no', 'no', 'no'),
  },
  'audit.view': {
    label: '감사 로그 열람',
    apis: 'API-114',
    grants: g('yes', 'cond', 'no', 'no', 'no'),
  },
  'ops.view': {
    label: '데이터 출처·잡 조회',
    apis: 'API-116',
    grants: g('yes', 'no', 'no', 'no', 'no'),
  },
  'ops.run': {
    label: '잡 수동 실행',
    apis: 'API-116 :run',
    grants: g('yes', 'no', 'no', 'no', 'no'),
  },
  'policy.create': {
    label: '정책 새 버전 생성',
    apis: 'API-117',
    grants: g('yes', 'no', 'no', 'no', 'no'),
  },
  'export.csv': {
    label: '내보내기(CSV)',
    apis: '—',
    grants: g('no', 'no', 'no', 'no', 'no'),
  },
} as const satisfies Record<string, Row>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: AdminRole, action: Permission): boolean =>
  PERMISSIONS[action].grants[role] !== 'no';

export const isGlobalRole = (role: AdminRole): boolean => role === 'OPERATOR';
