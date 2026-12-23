/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "core-no-apps",
      comment: "packages/core must stay app-agnostic: move shared types or ports into packages/core instead of importing apps/server or apps/web.",
      severity: "error",
      from: {
        path: "^packages/core/src"
      },
      to: {
        path: "^apps/(?:server|web)/"
      }
    },
    {
      name: "server-no-web",
      comment: "apps/server must never import apps/web: share contracts through packages/core (or packages/contracts once added).",
      severity: "error",
      from: {
        path: "^apps/server/src"
      },
      to: {
        path: "^apps/web/"
      }
    },
    {
      name: "web-no-server-or-core",
      comment: "apps/web must talk to the server over HTTP/SSE and only import browser-safe @luka-ai-hub/core/{activity,attachments,ciEvidence,tidyFrame,fileMarks,effort,questionAnswers,runOutputs} subpaths.",
      severity: "error",
      from: {
        path: "^apps/web/src"
      },
      to: {
        path: "^(?:apps/server/|node:|packages/core/(?!src/(?:activity|attachments|ciEvidence|tidyFrame|fileMarks|effort|questionAnswers|runOutputs)\\.ts$|dist/(?:activity|attachments|ciEvidence|tidyFrame|fileMarks|effort|questionAnswers|runOutputs)(?:\\.d\\.ts|\\.js)$))"
      }
    },
    {
      name: "server-module-no-cross-internal",
      comment: "Import another server module only via apps/server/src/modules/<domain>/index.ts (or compose both in app.ts).",
      severity: "error",
      from: {
        path: "^apps/server/src/modules/([^/]+)/"
      },
      to: {
        path: "^apps/server/src/modules/([^/]+)/",
        pathNot: [
          "^apps/server/src/modules/$1/",
          "^apps/server/src/modules/[^/]+/index\\.ts$"
        ]
      }
    },
    {
      name: "server-app-no-module-internals",
      comment: "Callers outside a server module must import its public apps/server/src/modules/<domain>/index.ts entry point.",
      severity: "error",
      from: {
        pathNot: "^apps/server/src/modules/"
      },
      to: {
        path: "^apps/server/src/modules/[^/]+/",
        pathNot: "^apps/server/src/modules/[^/]+/index\\.ts$"
      }
    },
    {
      name: "server-infra-no-modules",
      comment: "apps/server/src/infra/ is shared plumbing and must not depend on domain modules; invert the dependency or pass callbacks.",
      severity: "error",
      from: {
        path: "^apps/server/src/infra/"
      },
      to: {
        path: "^apps/server/src/modules/"
      }
    },
    {
      name: "web-feature-no-peer-imports",
      comment: "Web features must stay isolated from peer features: extract shared primitives to apps/web/src/shared/ or coordinate in App.tsx.",
      severity: "error",
      from: {
        path: "^apps/web/src/features/([^/]+)/"
      },
      to: {
        path: "^apps/web/src/features/",
        pathNot: "^apps/web/src/features/$1/"
      }
    },
    {
      name: "web-app-no-feature-internals",
      comment: "Import a web feature only via its public apps/web/src/features/<feature>/index.ts(x) entry point.",
      severity: "error",
      from: {
        pathNot: "^apps/web/src/features/"
      },
      to: {
        path: "^apps/web/src/features/[^/]+/",
        pathNot: "^apps/web/src/features/[^/]+/index\\.tsx?$"
      }
    },
    {
      name: "web-shared-no-features",
      comment: "apps/web/src/shared/ cannot depend on apps/web/src/features/: move shared helpers/components into shared/ instead.",
      severity: "error",
      from: {
        path: "^apps/web/src/shared/"
      },
      to: {
        path: "^apps/web/src/features/"
      }
    },
    {
      name: "no-sqlite-outside-db",
      comment: "Runtime node:sqlite imports are restricted to apps/server/src/infra/db/ (and the 5 legacy allowlisted files); use import type or pass a DB handle.",
      severity: "error",
      from: {
        pathNot: [
          "^apps/server/src/infra/db/",
          "^apps/server/src/db\\.ts$",
          "^apps/server/src/watch/store\\.ts$",
          "^apps/server/src/integration/store\\.ts$",
          "^apps/server/src/tidy/tidyIndex\\.ts$",
          "^packages/core/src/brain/brainFts\\.ts$"
        ]
      },
      to: {
        path: "^node:sqlite$",
        dependencyTypesNot: ["type-only"]
      }
    },
    {
      name: "no-circular",
      comment: "Break the circular dependency by extracting shared types/helpers into a leaf module or inverting the dependency.",
      severity: "error",
      from: {},
      to: {
        circular: true
      }
    },
    {
      name: "no-orphans",
      comment: "Remove this unused production file or wire it into its module or package entry point.",
      severity: "error",
      from: {
        orphan: true,
        pathNot: [
          "(^|/)\\.[^/]+\\.(?:js|cjs|mjs|ts|json)$",
          "\\.d\\.ts$",
          "(^|/)index\\.ts$",
          "^apps/web/src/main\\.tsx$",
          "^apps/server/src/(?:autoRun|company|integration)/cli\\.ts$"
        ]
      },
      to: {}
    }
  ],
  options: {
    doNotFollow: {
      path: "node_modules"
    },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"]
    }
  }
};
