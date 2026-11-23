export const PROBLEM_BASE_URI = 'https://modu-road.example/problems/';

export const PROBLEMS = {
  'validation-failed': { status: 422, title: 'Validation failed', title_key: 'error.validation' },
  'bad-request': { status: 400, title: 'Bad request', title_key: 'error.bad_request' },
  'device-token-invalid': {
    status: 401,
    title: 'Device token missing or invalid',
    title_key: 'error.device_token',
  },
  'session-expired': { status: 401, title: 'Session expired', title_key: 'error.session_expired' },
  'invalid-credentials': {
    status: 401,
    title: 'Invalid credentials',
    title_key: 'error.invalid_credentials',
  },
  'totp-required': { status: 401, title: 'TOTP code required', title_key: 'error.totp_required' },
  'csrf-invalid': { status: 403, title: 'CSRF token invalid', title_key: 'error.csrf' },
  'forbidden-role': { status: 403, title: 'Forbidden', title_key: 'error.forbidden' },
  'not-found': { status: 404, title: 'Not found', title_key: 'error.not_found' },
  'invalid-transition': {
    status: 409,
    title: 'Invalid state transition',
    title_key: 'error.invalid_transition',
  },
  conflict: { status: 409, title: 'Conflict', title_key: 'error.conflict' },
  'precondition-failed': {
    status: 412,
    title: 'Precondition failed',
    title_key: 'error.stale_version',
  },
  'idempotency-mismatch': {
    status: 422,
    title: 'Idempotency key reused with a different body',
    title_key: 'error.idempotency',
  },
  'account-locked': { status: 423, title: 'Account locked', title_key: 'error.account_locked' },
  'rate-limited': { status: 429, title: 'Too many requests', title_key: 'error.rate_limited' },
  'report-daily-limit': {
    status: 429,
    title: 'Daily report limit reached',
    title_key: 'report.daily_limit',
  },
  'out-of-service-area': {
    status: 422,
    title: 'Out of service area',
    title_key: 'route.no_route.out_of_area',
  },
  'photo-required': {
    status: 422,
    title: 'Exactly one photo required',
    title_key: 'report.photo_required',
  },
  'photo-too-large': { status: 413, title: 'Photo too large', title_key: 'report.photo_too_large' },
  'photo-type-unsupported': {
    status: 415,
    title: 'Photo type not supported',
    title_key: 'report.photo_type',
  },
  'route-geometry-invalid': {
    status: 422,
    title: 'Route geometry invalid',
    title_key: 'fac.route_invalid',
  },
  'upstream-unavailable': {
    status: 502,
    title: 'Upstream unavailable',
    title_key: 'error.upstream',
  },
  'upstream-timeout': {
    status: 504,
    title: 'Upstream timeout',
    title_key: 'error.upstream_timeout',
  },
  maintenance: { status: 503, title: 'Service unavailable', title_key: 'error.maintenance' },
  'route-timeout': {
    status: 503,
    title: 'Route computation timed out',
    title_key: 'route.timeout',
  },
  'feature-blocked': {
    status: 403,
    title: 'Feature not enabled',
    title_key: 'error.feature_blocked',
  },
  'route-invariant': {
    status: 500,
    title: 'Route safety check failed',
    title_key: 'error.internal',
  },
  'not-ready': { status: 503, title: 'Service not ready', title_key: 'error.not_ready' },
  internal: { status: 500, title: 'Internal server error', title_key: 'error.internal' },
} as const satisfies Record<string, { status: number; title: string; title_key: string }>;

export type ProblemSlug = keyof typeof PROBLEMS;

export const problemType = (slug: ProblemSlug): string => `${PROBLEM_BASE_URI}${slug}`;
