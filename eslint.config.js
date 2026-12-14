import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettierConfig from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-public/**',
      'node_modules/**',
      'public/**',
      'scripts/**/*.py',
      'scripts/**/*.mjs',
      '.moments-tmp/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['server/**/*.ts', 'shared/**/*.ts', 'src/**/*.{ts,tsx}'],
    ignores: ['shared/mediaUrls.ts', '**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'Literal[value=/\\/media\\/derivatives\\//][value!="/media/derivatives/:assetId/:purpose"]',
          message:
            'Do not hardcode `/media/derivatives/...` URLs outside `shared/mediaUrls.ts`. Use `buildDerivativeUrl(...)` from `shared/mediaUrls.ts`.',
        },
        {
          selector: 'TemplateElement[value.raw=/\\/media\\/derivatives\\//]',
          message:
            'Do not construct `/media/derivatives/...` URLs via template literals outside `shared/mediaUrls.ts`. Use `buildDerivativeUrl(...)` from `shared/mediaUrls.ts`.',
        },
        {
          selector: 'Literal[value=/[?&]cp=\\d+/]',
          message:
            'Do not hardcode derivative cache-policy query parameters (`cp=`) outside `shared/mediaUrls.ts`. Use `buildDerivativeUrl(...)`.',
        },
        {
          selector: 'TemplateElement[value.raw=/[?&]cp=/]',
          message:
            'Do not append derivative cache-policy query parameters (`cp=`) outside `shared/mediaUrls.ts`. Use `buildDerivativeUrl(...)`.',
        },
      ],
    },
  },
  prettierConfig,
);
