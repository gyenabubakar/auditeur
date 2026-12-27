const scopes = [
  'core',
  'postgres',
  'mysql',
  'sqlite',
  'svelte',
  'shadcn-svelte',
  'examples',
  'spec',
  'repo',
  'ci',
  'deps',
];

export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'header-max-length': [2, 'always', 120],
    'scope-enum': [2, 'always', scopes],
    'subject-case': [0],
    'type-enum': [
      2,
      'always',
      [
        'build',
        'chore',
        'ci',
        'docs',
        'feat',
        'fix',
        'perf',
        'refactor',
        'revert',
        'style',
        'test',
      ],
    ],
  },
};
