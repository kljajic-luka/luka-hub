import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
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
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: {
        module: "readonly",
        require: "readonly",
        exports: "readonly",
        __dirname: "readonly",
        __filename: "readonly"
      }
    }
  },
  {
    rules: {
      "no-empty": ["error", { allowEmptyCatch: false }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_"
        }
      ]
    }
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "error",
        {
          prefer: "type-imports"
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
              group: [
                "**/apps/server/**",
                "**/apps/web/**",
                "../../apps/**",
                "@luka-ai-hub/server",
                "@luka-ai-hub/server/*",
                "@luka-ai-hub/web",
                "@luka-ai-hub/web/*"
              ],
              message: "packages/core must remain independent of apps/server and apps/web. Move shared types/ports into packages/core."
            }
          ]
        }
      ]
    }
  },
  {
    files: ["apps/server/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/apps/web/**",
                "../../web/**",
                "@luka-ai-hub/web",
                "@luka-ai-hub/web/*"
              ],
              message: "apps/server must never import apps/web. Share contracts via packages/core (or packages/contracts once added)."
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
              group: [
                "**/apps/server/**",
                "**/packages/core/**",
                "../../server/**",
                "../../../packages/core/**",
                "@luka-ai-hub/server",
                "@luka-ai-hub/server/*",
                "node:*"
              ],
              message: "apps/web must communicate over HTTP/SSE APIs and never import server, core source paths, or node:* internals."
            },
            {
              regex: "^@luka-ai-hub/core(?:/(?!(?:activity|attachments|ciEvidence|tidyFrame|fileMarks|effort|questionAnswers|runOutputs)$).+)?$",
              message: "apps/web may only import browser-safe @luka-ai-hub/core/{activity,attachments,ciEvidence,tidyFrame,fileMarks,effort,questionAnswers,runOutputs} subpaths, never @luka-ai-hub/core root or Node internals."
            }
          ]
        }
      ]
    }
  },
  {
    files: [
      "packages/core/src/**/*.ts",
      "apps/server/src/**/*.ts",
      "apps/web/src/**/*.{ts,tsx}"
    ],
    plugins: {
      boundaries
    },
    settings: {
      "import/resolver": {
        typescript: {
          alwaysTryTypes: true,
          noWarnOnMultipleProjects: true,
          project: [
            "packages/core/tsconfig.json",
            "apps/server/tsconfig.json",
            "apps/web/tsconfig.json"
          ]
        }
      },
      "boundaries/include": [
        "packages/core/src/**/*",
        "apps/server/src/**/*",
        "apps/web/src/**/*"
      ],
      "boundaries/files": [
        {
          pattern: "packages/core/src/{activity,attachments,ciEvidence,tidyFrame,fileMarks,effort,questionAnswers,runOutputs}.ts",
          category: "core-shared"
        }
      ],
      "boundaries/elements": [
        {
          type: "server-module",
          pattern: "apps/server/src/modules/*",
          capture: ["domain"]
        },
        {
          type: "server-infra",
          pattern: "apps/server/src/infra"
        },
        {
          type: "server-app",
          pattern: "apps/server/src"
        },
        {
          type: "web-feature",
          pattern: "apps/web/src/features/*",
          capture: ["feature"]
        },
        {
          type: "web-shared",
          pattern: "apps/web/src/shared"
        },
        {
          type: "web-app",
          pattern: "apps/web/src"
        },
        {
          type: "core",
          pattern: "packages/core/src"
        }
      ]
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          message: "Architecture boundary violation (ADR 0070): {{ from.element.type }} cannot import {{ to.element.type }}. Route cross-boundary access through public index.ts entry points or packages/core.",
          policies: [
            {
              from: { element: { type: "core" } },
              allow: { to: { element: { type: "core" } } }
            },
            {
              from: { element: { type: "server-infra" } },
              allow: { to: { element: { type: ["core", "server-infra"] } } }
            },
            {
              from: { element: { type: "server-module" } },
              allow: {
                to: {
                  element: [
                    { type: "core" },
                    { type: "server-infra" },
                    { type: "server-app" },
                    {
                      type: "server-module",
                      captured: { domain: "{{ from.captured.domain }}" }
                    },
                    {
                      type: "server-module",
                      fileInternalPath: "index.ts"
                    }
                  ]
                }
              }
            },
            {
              from: { element: { type: "server-app" } },
              allow: {
                to: {
                  element: [
                    { type: "core" },
                    { type: "server-infra" },
                    { type: "server-app" },
                    {
                      type: "server-module",
                      fileInternalPath: "index.ts"
                    }
                  ]
                }
              }
            },
            {
              from: { element: { type: ["web-shared", "web-feature", "web-app"] } },
              allow: { to: { file: { categories: "core-shared" } } }
            },
            {
              from: { element: { type: "web-shared" } },
              allow: { to: { element: { type: "web-shared" } } }
            },
            {
              from: { element: { type: "web-feature" } },
              allow: {
                to: {
                  element: [
                    { type: "web-shared" },
                    { type: "web-app" },
                    {
                      type: "web-feature",
                      captured: { feature: "{{ from.captured.feature }}" }
                    }
                  ]
                }
              }
            },
            {
              from: { element: { type: "web-app" } },
              allow: {
                to: {
                  element: [
                    { type: "web-shared" },
                    { type: "web-app" },
                    {
                      type: "web-feature",
                      fileInternalPath: ["index.ts", "index.tsx"]
                    }
                  ]
                }
              }
            }
          ]
        }
      ]
    }
  },
  {
    // ADR 0070 A8: a server module file stays small enough to read whole; split it before it grows past this.
    files: ["apps/server/src/modules/**/*.ts"],
    rules: {
      "max-lines": ["error", { max: 400 }]
    }
  }
);
