import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist', 'dist-bench', 'bench/out', 'dev-dist', 'coverage', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // The engine must stay pure: no DOM, no timers, no Math.random.
    files: ['src/engine/**/*.ts', 'src/rng/**/*.ts', 'src/ai/**/*.ts', 'src/replay/**/*.ts'],
    languageOptions: { globals: {} },
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use the seeded RNG in src/rng.' },
        { object: 'Date', property: 'now', message: 'The engine counts ticks, not time.' },
      ],
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'setTimeout',
        'setInterval',
        'requestAnimationFrame',
        'performance',
        'localStorage',
      ],
    },
  },
  {
    // Agents must give the same moves every run: no clocks either. Timing is the runner's job.
    files: ['src/ai/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'setTimeout',
        'setInterval',
        'requestAnimationFrame',
        'performance',
        'localStorage',
        { name: 'Date', message: 'Agents must not read the clock; the runner times them.' },
      ],
    },
  },
);
