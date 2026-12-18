// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.expo/*', 'coverage/*', 'REVIEW-*/*'],
  },
  {
    // Satır içi eslint-disable yorumları yok sayılır: kural bastırma yasak.
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'TSAnyKeyword', message: 'any kullanılmaz.' },
      ],
      '@typescript-eslint/ban-ts-comment': 'error',
    },
  },
]);
