// @ts-check

/** @type {import('prettier').Config} */
const config = {
  arrowParens: 'always',
  bracketSpacing: true,
  jsxSingleQuote: false,
  quoteProps: 'as-needed',
  singleQuote: true,
  semi: true,
  printWidth: 100,
  useTabs: false,
  tabWidth: 2,
  trailingComma: 'all',
  plugins: ['@ianvs/prettier-plugin-sort-imports'],
  // Packages, then the package's own src (`~/`), then the same folder (`./`); types after each.
  importOrder: [
    '<THIRD_PARTY_MODULES>',
    '<TYPES><THIRD_PARTY_MODULES>',
    '<TYPES>',
    // SvelteKit's virtual modules and the app's `#lib/*` subpath imports.
    '^[$#]',
    '<TYPES>^[$#]',
    '^~/',
    '<TYPES>^~/',
    '^[.]',
    '<TYPES>^[.]',
    '',
  ],
  overrides: [
    {
      // The docs' code blocks are checked by twoslash: `// @filename:` splits a block into files and `// ^?` points
      // at a column, so formatting or sorting the code inside them breaks them.
      files: ['*.md', '*.mdx'],
      options: { embeddedLanguageFormatting: 'off' },
    },
  ],
};

export default config;
