/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'MB-contracts-leaf',
      comment: 'packages/contracts는 다른 워크스페이스 패키지에 의존하지 않는다',
      severity: 'error',
      from: { path: '^packages/contracts/' },
      to: { path: '^(apps|packages/(?!contracts/)|workers)/|^@modu/(?!contracts$)' },
    },
    {
      name: 'pure-core',
      comment: 'core·nav-core는 프레임워크·I/O 없이 contracts만 의존',
      severity: 'error',
      from: { path: '^packages/(core|nav-core)/src/' },
      to: {
        pathNot: '^packages/(contracts|core|nav-core)/',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'no-node-io',
      comment: 'core·nav-core는 Node 내장 I/O 모듈을 쓰지 않는다',
      severity: 'error',
      from: { path: '^packages/(core|nav-core)/src/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'apps-no-server-logic',
      comment: '앱·대시보드는 db·core·ai를 import하지 않는다 — 서버 판정 결과만 표시',
      severity: 'error',
      from: { path: '^apps/(mobile|dashboard)/' },
      to: { path: '^packages/(db|core|ai)/|^@modu/(db|core|ai)$' },
    },
    {
      name: 'ai-sdk-only-in-ai',
      comment: '외부 AI SDK는 packages/ai에서만',
      severity: 'error',
      from: { pathNot: '^packages/ai/' },
      to: { path: 'node_modules/@anthropic-ai/' },
    },
    {
      name: 'MB-ai-no-db',
      comment: 'packages/ai는 db를 직접 import하지 않는다(저장은 포트로)',
      severity: 'error',
      from: { path: '^packages/ai/' },
      to: { path: '^packages/db/|^@modu/db$' },
    },
    {
      name: 'MB-workers-no-apps',
      comment: 'workers는 apps/*를 import하지 않는다',
      severity: 'error',
      from: { path: '^workers/' },
      to: { path: '^apps/|^@modu/(api|mobile|dashboard)$' },
    },
    {
      name: 'MB-db-no-domain',
      comment: 'packages/db는 contracts만 의존(도메인 로직·HTTP 금지)',
      severity: 'error',
      from: { path: '^packages/db/src/' },
      to: {
        path: '^(apps|workers|packages/(core|nav-core|ai|ui|copy|tools))/|^@modu/(?!contracts$)',
      },
    },
    {
      name: 'MB-workspace-declared',
      comment:
        '해석되지 않는 import 금지 — 워크스페이스 패키지는 package.json 의존성에 선언해야 하고, 선언 없이 우회하는 import도 여기서 잡힌다',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|coverage|[.]expo|[.]next|android|ios)/' },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    preserveSymlinks: false,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
