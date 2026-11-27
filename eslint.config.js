// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'supabase/*'],
  },
  {
    rules: {
      // Screens load data from Supabase in effects (fetch on mount / on id change),
      // which this React Compiler rule reports. Keep it visible as a warning.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
]);
