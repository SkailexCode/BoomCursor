import globals from 'globals';

/**
 * ESLint (flat config) — filet resserré sur les règles qui attrapent
 * les régressions silencieuses : variables/imports inutilisés (c'est
 * ainsi qu'un bloc de helpers dupliqué dans game-core.js est passé
 * inaperçu), masquage de portée (no-shadow) et clés dupliquées.
 * Le style de mise en forme est délégué à Prettier, séparément.
 */
const baseRules = {
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  'no-shadow': 'warn',
  'no-dupe-keys': 'error',
  'no-undef': 'error',
};

const moduleOptions = (extraGlobals = {}) => ({
  ecmaVersion: 'latest',
  sourceType: 'module',
  globals: { ...extraGlobals },
});

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**'],
  },
  {
    files: ['src/**/*.js'],
    languageOptions: moduleOptions(globals.browser),
    rules: baseRules,
  },
  {
    files: ['server/**/*.js', 'scripts/**/*.mjs', 'test/**/*.js', '*.config.js'],
    languageOptions: moduleOptions(globals.node),
    rules: baseRules,
  },
  {
    // Runtime Workers : WebSocketPair et les APIs fetch sont spécifiques.
    files: ['cloudflare/**/*.js'],
    languageOptions: moduleOptions({ ...globals.node, WebSocketPair: 'readonly' }),
    rules: baseRules,
  },
];
