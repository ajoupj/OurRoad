// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      'engines/ourroad-engine/**',
      'engines/dist/**',
      'apps/dashboard/public/ai/**',
      'out/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/.expo/**',
      '**/.vercel/**',
      '**/.next/**',
      '**/next-env.d.ts',
      '**/expo-env.d.ts',
      'apps/mobile/android/**',
      'apps/mobile/dist/**',
      'apps/mobile/ios/**',
      'packages/db/migrations/**',
      'packages/contracts/openapi/**',
      'tools/factory/**',
      'workers-py/**',
      'design/**',
      'evidence/**',
      '_source/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
    },
  },
  {
    files: [
      'infra/scripts/**/*.{mjs,mts}',
      'packages/*/scripts/**/*.ts',
      'workers/mocks/**/*.ts',
      '**/*-cli.ts',
      '*.config.{js,mjs,cjs,ts}',
      '.dependency-cruiser.cjs',
    ],
    rules: { 'no-console': 'off', '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['apps/mobile/metro.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: [
      'apps/mobile/**/*.{ts,tsx}',
      'apps/dashboard/**/*.{ts,tsx}',
      'packages/ui/**/*.{ts,tsx}',
    ],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser } },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    files: [
      'apps/mobile/**/*.{ts,tsx}',
      'apps/dashboard/**/*.{ts,tsx}',
      'packages/ui/src/**/*.{ts,tsx}',
    ],
    ignores: ['packages/ui/src/generated/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]/]',
          message: '색 hex를 직접 쓰지 말고 @modu/ui 토큰(colorAt, CSS 변수)을 쓰세요.',
        },
        {
          selector: 'TemplateElement[value.raw=/#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]/]',
          message: '색 hex를 직접 쓰지 말고 @modu/ui 토큰(colorAt, CSS 변수)을 쓰세요.',
        },
      ],
    },
  },
  prettier,
);
