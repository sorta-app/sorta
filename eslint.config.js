import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["dist/", "mac/app/", "mac/release/", "**/node_modules/"] },
  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "no-unused-vars": ["error", { args: "after-used", argsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "prefer-const": "error",
      "no-var": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-shadow": "error",
      "no-param-reassign": "off",
      // sanitizers strip control characters on purpose
      "no-control-regex": "off",
    },
  },
  // the page: ES modules bundled by esbuild into one script
  { files: ["src/**/*.js"], languageOptions: { sourceType: "module", globals: globals.browser } },
  // layers: engine (pure rules) <- io, lib <- core (state, sorting, AI) <- ui. Nothing below ui touches the DOM.
  {
    files: ["src/engine/**/*.js", "src/lib/**/*.js", "src/io/**/*.js", "src/core/**/*.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/ui/*", "**/ui/**"],
              message: "The core can't import the interface: emit an event (core/events.js) instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/engine/**/*.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/core/**", "**/io/**", "**/ui/**", "**/lib/**"], message: "The engine is self-contained." },
          ],
        },
      ],
    },
  },
  // the Electron shell: CommonJS on Node, except host.js, which runs in the page
  {
    files: ["mac/**/*.js", "mac/**/*.cjs", "tools/**/*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
  },
  { files: ["mac/host.js"], languageOptions: { sourceType: "script", globals: globals.browser } },
  {
    files: ["*.js", "*.mjs", "test/**/*.mjs", "tools/**/*.mjs"],
    languageOptions: { sourceType: "module", globals: globals.node },
  },
];
