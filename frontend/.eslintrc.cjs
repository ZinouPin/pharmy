module.exports = {
  root: true,
  env: { browser: true, es2022: true, node: true },
  extends: [
    "eslint:recommended",
    "plugin:@typescript-eslint/recommended",
    "plugin:@typescript-eslint/recommended-requiring-type-checking",
    "plugin:react/recommended",
    "plugin:react/jsx-runtime",
    "plugin:react-hooks/recommended",
    "plugin:jsx-a11y/recommended",
  ],
  ignorePatterns: ["dist", "node_modules", "*.config.js", "*.config.ts", ".eslintrc.cjs"],
  parser: "@typescript-eslint/parser",
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    ecmaFeatures: { jsx: true },
    project: ["./tsconfig.app.json"],
  },
  plugins: ["@typescript-eslint", "react", "react-hooks", "react-refresh", "jsx-a11y"],
  settings: {
    react: { version: "detect" },
  },
  rules: {
    "react/react-in-jsx-scope": "off",
    "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    "@typescript-eslint/no-unused-vars": [
      "error",
      { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
    ],
    "@typescript-eslint/consistent-type-imports": [
      "error",
      { prefer: "type-imports", fixStyle: "inline-type-imports" },
    ],
    "@typescript-eslint/no-explicit-any": "error",
    "no-console": ["warn", { allow: ["warn", "error"] }],
    "react/prop-types": "off",
  },
  overrides: [
    {
      files: ["**/*.tsx"],
      rules: {
        // Type-checking rules require the project; keep them on for tsx.
      },
    },
    {
      // Test files (F3.15): vitest mocks and inline render wrappers legitimately
      // trip the type-checking rules below (vi.importActual type annotation,
      // `this`-binding on mock methods, display-name on one-off test wrappers,
      // unsafe member access on `vi.mocked(...).mock.calls` args, unsafe returns
      // from `() => mHook()` mock factories that return `any`). They carry no
      // production risk, so they're relaxed here only.
      files: ["**/*.{test,spec}.{ts,tsx}", "src/test/**/*.{ts,tsx}"],
      rules: {
        "@typescript-eslint/consistent-type-imports": "off",
        "@typescript-eslint/no-unsafe-member-access": "off",
        "@typescript-eslint/no-unsafe-call": "off",
        "@typescript-eslint/no-unsafe-assignment": "off",
        "@typescript-eslint/no-unsafe-argument": "off",
        "@typescript-eslint/no-unsafe-return": "off",
        "@typescript-eslint/unbound-method": "off",
        "react/display-name": "off",
      },
    },
  ],
};
