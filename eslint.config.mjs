import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/.hub/**",
      "**/.claude/**",
      "apps/web/public/sw.js"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          "argsIgnorePattern": "^_",
          "varsIgnorePattern": "^_"
        }
      ]
    }
  },
  {
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/apps/server/**", "**/apps/web/**", "../../apps/**", "@luka/server", "@luka/web"],
              message: "packages/core must remain independent of apps/server and apps/web."
            }
          ]
        }
      ]
    }
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/apps/server/**", "**/packages/core/**", "../../server/**", "../../../packages/core/**", "@luka/server", "@luka/core", "node:*"],
              message: "apps/web must communicate over HTTP/SSE APIs and never import server, core, or node:* internals."
            }
          ]
        }
      ]
    }
  }
);
