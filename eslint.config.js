// ESLint 扁平配置：使用 Expo 官方规则，不额外引入代码风格依赖。
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  ...expoConfig,
  {
    ignores: ['dist/*', 'ios/*', 'android/*', 'node_modules/*', '.expo/*'],
  },
]);
