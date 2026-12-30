import parser from '@typescript-eslint/parser'
export default [
  {
    files: ['**/*.tsx', '**/*.ts'],
    languageOptions: { parser },
    rules: {
      'no-debugger': 'error',
      'no-constant-condition': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-empty': 'error',
      'no-fallthrough': 'error',
      eqeqeq: 'error',
      'no-alert': 'error',
    },
  },
]
