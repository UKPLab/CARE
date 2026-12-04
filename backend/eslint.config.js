const tseslint = require("typescript-eslint");

module.exports = [{
  ignores: ["node_modules/**", "coverage/**"],
}, {
  files: ["**/*.js"],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      project: "./tsconfig.eslint.json",
      tsconfigRootDir: __dirname,
    },
  },
  plugins: {
    "@typescript-eslint": tseslint.plugin,
  },
  rules: {
    "@typescript-eslint/no-misused-promises": [
      "error",
      {
        checksConditionals: true,
        checksSpreads: false,
        checksVoidReturn: false,
      },
    ],
  },
}];
