import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runGit } from "../src/git.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function start(options: Partial<AppServerDeps> = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "hub-a5-")));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  const brainDir = path.join(root, "brain");
  await fs.mkdir(brainDir);
  const { app, server, db } = createAppServer({
    adapters: [],
    hubDir: root,
    brainDir,
    projectsRoot: path.join(root, "projects"),
    ...options
  });
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Unexpected server address");

  const request = (route: string, init?: RequestInit) =>
    fetch("http://127.0.0.1:" + address.port + "/api/" + route, init);
  const json = (method: string, body: unknown): RequestInit => ({
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  // The HTTP contract includes generated file names and journal ids. Keep their shape
  // while removing host paths, wall-clock values and random ids.
  const snapshot = (body: unknown): unknown =>
    JSON.parse(JSON.stringify(body, (_key, value: unknown) => {
      if (typeof value !== "string") return value;
      return value.replaceAll(root, "<tmp>")
        .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z\b/g, "<time>")
        .replace(/\b\d{4}-W\d{2}\b/g, "<week>")
        .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "<date>")
        .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, "<id>")
        .replace(/\bcheck-<date>-[0-9a-f]{6}\b/g, "<check-id>");
    }));
  const read = async (res: Response) => ({ status: res.status, body: snapshot(await res.json()) });
  const get = async (route: string) => read(await request(route));
  const post = async (route: string, body: unknown = {}) => read(await request(route, json("POST", body)));
  return { app, db, root, brainDir, request, read, get, post, json };
}

describe("brain and research route parity with the inline handlers (ADR 0070 A5)", () => {
  it("keeps the moved registrations between the same neighboring routes", async () => {
    const { app } = await start();
    const moved = /^\/api\/(?:brain|context|lessons|decisions|review-items|learning|personas|research)(?:\/|$)/;
    const routes = app.routes.filter((route) => route.method !== "ALL");
    expect(routes.flatMap((route, index) =>
      [routes[index - 1], route, routes[index + 1]].some((neighbor) => neighbor && moved.test(neighbor.path))
        ? [route.method + " " + route.path]
        : []
    )).toMatchInlineSnapshot(`
      [
        "GET /api/agents/grok/personas",
        "GET /api/personas",
        "GET /api/agents/grok/pending",
        "POST /api/agents/grok/pack",
        "GET /api/research/runs",
        "POST /api/research/check",
        "GET /api/research/check/:id",
        "POST /api/research/runs/:id/collect",
        "POST /api/research/runs/:id/decide",
        "GET /api/research/runs/:id/assets/:name",
        "POST /api/agents/grok/poll",
        "POST /api/messages/:id/answers",
        "GET /api/context",
        "GET /api/context/bundle",
        "GET /api/context/memory-file",
        "PUT /api/context/memory-file",
        "GET /api/context/journal",
        "POST /api/context/journal/:id/undo",
        "POST /api/context/state",
        "POST /api/context/ideas",
        "POST /api/context/adr",
        "GET /api/decisions",
        "GET /api/decisions/history",
        "POST /api/decisions",
        "GET /api/lessons",
        "POST /api/lessons",
        "GET /api/review-items",
        "POST /api/review-items",
        "POST /api/threads/:id/distill",
        "POST /api/threads/:id/say-back/:action",
        "GET /api/brain/grok-pack",
        "GET /api/brain/digest",
        "POST /api/brain/digest/seen",
        "POST /api/brain/digest/undo",
        "POST /api/brain/digest/:id/:action",
        "POST /api/brain/lint",
        "POST /api/threads/:id/retro",
        "GET /api/threads/:id/retro",
        "POST /api/review-items/:id/approve",
        "POST /api/review-items/:id/drop",
        "POST /api/review-items/:id/graduate",
        "POST /api/review-items/:id/evaluate",
        "GET /api/lessons/versions",
        "POST /api/lessons/eval-cases",
        "POST /api/lessons/versions/:id/rollback",
        "GET /api/learning/metrics",
        "POST /api/lesson-checks/:id/build",
        "POST /api/accounts/antigravity/add-account",
        "POST /api/context/capture",
        "GET /api/workspaces",
        "POST /api/notifications/presence",
        "GET /api/brain/sync",
        "POST /api/brain/sync",
        "GET /api/tools",
      ]
    `);
  });

  it("keeps auth and JSON body limits ahead of the route handlers", async () => {
    const s = await start({ hubToken: "parity-test-token" });
    const authorization = { authorization: "Bearer parity-test-token", "content-type": "application/json" };
    expect({
      unauthorized: await s.get("research/runs"),
      wrongHost: await s.read(await s.app.request("/api/context", { headers: { ...authorization, host: "foreign.invalid" } })),
      limited: await s.read(await s.request("context/adr", { method: "POST", headers: authorization, body: "x".repeat(2 * 1024 * 1024 + 1) })),
      malformed: await s.read(await s.request("context/adr", { method: "POST", headers: authorization, body: "{" }))
    }).toMatchInlineSnapshot(`
      {
        "limited": {
          "body": {
            "error": "Request body too large",
          },
          "status": 413,
        },
        "malformed": {
          "body": {
            "error": "Invalid JSON request body",
          },
          "status": 400,
        },
        "unauthorized": {
          "body": {
            "error": "Unauthorized: valid Tailscale identity or HUB_TOKEN required",
          },
          "status": 401,
        },
        "wrongHost": {
          "body": {
            "error": "Host "foreign.invalid" is not allowed (set HUB_ALLOWED_HOSTS to add one)",
          },
          "status": 403,
        },
      }
    `);
  });

  it("keeps context, personas and memory journal reads and writes", async () => {
    const s = await start();
    await fs.writeFile(path.join(s.brainDir, "AGENTS.md"), "# Fixture rules\n");
    await fs.writeFile(path.join(s.brainDir, "PROFILE.md"), "# Fixture profile\n");
    const personaDir = path.join(s.brainDir, "personas");
    await fs.mkdir(personaDir);
    for (const role of ["pm", "ops", "critic"]) {
      await fs.writeFile(path.join(personaDir, "grok-" + role + ".md"), "# @" + role + "\n\n- Role: Fixture " + role + "\n");
    }
    const put = await s.request("context/memory-file", s.json("PUT", {
      layer: "global", path: "PROFILE.md", content: "# Parity profile\n"
    }));
    const { entry } = await put.clone().json() as { entry: { id: string } };
    expect({
      edit: await s.read(put),
      file: await s.get("context/memory-file?layer=global&path=PROFILE.md"),
      blockedFile: await s.get("context/memory-file?layer=global&path=private%2Fhidden.md"),
      journal: await s.get("context/journal"),
      undo: await s.post("context/journal/" + entry.id + "/undo"),
      undoneFile: await s.get("context/memory-file?layer=global&path=PROFILE.md"),
      context: await s.get("context"),
      bundle: await s.get("context/bundle?maxChars=20"),
      badCap: await s.get("context/bundle?maxChars=0"),
      personas: await s.get("personas"),
      idea: await s.post("context/ideas", { title: "Parity idea", body: "Save the idea." })
    }).toMatchInlineSnapshot(`
      {
        "badCap": {
          "body": {
            "error": "maxChars must be a positive integer",
          },
          "status": 400,
        },
        "blockedFile": {
          "body": {
            "error": "private/hidden.md is not a memory file",
          },
          "status": 403,
        },
        "bundle": {
          "body": {
            "bundle": "=== G
      ...[truncated]",
            "maxChars": 20,
            "sources": [
              {
                "chars": 20,
                "kind": "profile",
                "label": "Global Profile (PROFILE.md)",
                "layer": "global",
                "path": "PROFILE.md",
                "truncated": true,
              },
            ],
            "truncated": true,
            "usedChars": 20,
            "workspaceId": "global",
          },
          "status": 200,
        },
        "context": {
          "body": {
            "adrs": [],
            "bundle": "=== GLOBAL PROFILE (PROFILE.md) ===
      # Fixture profile

      === GLOBAL RULES (AGENTS.md) ===
      # Fixture rules

      === AVAILABLE PERSONAS ===
      - @grok-critic (Fixture critic)
      - @grok-ops (Fixture ops)
      - @grok-pm (Fixture pm)",
            "bundleMeta": {
              "maxChars": 16000,
              "sources": [
                {
                  "chars": 53,
                  "kind": "profile",
                  "label": "Global Profile (PROFILE.md)",
                  "layer": "global",
                  "path": "PROFILE.md",
                  "truncated": false,
                },
                {
                  "chars": 48,
                  "kind": "rules",
                  "label": "Global Rules (AGENTS.md)",
                  "layer": "global",
                  "path": "AGENTS.md",
                  "truncated": false,
                },
                {
                  "chars": 108,
                  "kind": "personas",
                  "label": "Available Personas",
                  "layer": "global",
                  "path": "personas",
                  "truncated": false,
                },
              ],
              "truncated": false,
              "usedChars": 213,
            },
            "decisions": [],
            "ideas": [],
            "lessons": [],
            "personas": [
              {
                "content": "# @critic

      - Role: Fixture critic
      ",
                "filename": "grok-critic.md",
                "handle": "@grok-critic",
                "id": "grok-critic",
                "name": "@critic",
                "path": "personas/grok-critic.md",
                "role": "Fixture critic",
              },
              {
                "content": "# @ops

      - Role: Fixture ops
      ",
                "filename": "grok-ops.md",
                "handle": "@grok-ops",
                "id": "grok-ops",
                "name": "@ops",
                "path": "personas/grok-ops.md",
                "role": "Fixture ops",
              },
              {
                "content": "# @pm

      - Role: Fixture pm
      ",
                "filename": "grok-pm.md",
                "handle": "@grok-pm",
                "id": "grok-pm",
                "name": "@pm",
                "path": "personas/grok-pm.md",
                "role": "Fixture pm",
              },
            ],
            "profile": "# Fixture profile
      ",
            "rules": "# Fixture rules
      ",
            "state": "",
            "summary": {
              "adrsCount": 0,
              "decisionsCount": 0,
              "ideasCount": 0,
              "lastUpdated": null,
              "lessonsCount": 0,
              "openQuestionsCount": 0,
              "stateHeadline": "No active state yet",
            },
            "workspace": {
              "color": null,
              "createdAt": "<time>",
              "defaultAgent": "claude",
              "id": "global",
              "kind": "brain",
              "name": "Global Brain",
              "path": "<tmp>/brain",
              "rolePaths": null,
              "updatedAt": "<time>",
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
        "edit": {
          "body": {
            "entry": {
              "at": "<time>",
              "charsDelta": -1,
              "created": false,
              "id": "<id>",
              "layer": "global",
              "relPath": "PROFILE.md",
              "source": "edit",
              "threadId": null,
              "undone": false,
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
        "file": {
          "body": {
            "content": "# Parity profile
      ",
            "exists": true,
            "layer": "global",
            "path": "PROFILE.md",
            "workspaceId": "global",
          },
          "status": 200,
        },
        "idea": {
          "body": {
            "filename": "<date>-parity-idea.md",
            "path": "ideas/<date>-parity-idea.md",
            "workspaceId": "global",
          },
          "status": 201,
        },
        "journal": {
          "body": {
            "entries": [
              {
                "at": "<time>",
                "charsDelta": -1,
                "created": false,
                "id": "<id>",
                "layer": "global",
                "relPath": "PROFILE.md",
                "source": "edit",
                "threadId": null,
                "undone": false,
              },
            ],
            "workspaceId": "global",
          },
          "status": 200,
        },
        "personas": {
          "body": {
            "personas": [
              {
                "duties": [],
                "handle": "@critic",
                "id": "critic",
                "name": "@critic",
                "role": "Fixture critic",
                "tools": [
                  "read",
                ],
                "voice": null,
                "webhookConfigured": false,
              },
              {
                "duties": [],
                "handle": "@ops",
                "id": "ops",
                "name": "@ops",
                "role": "Fixture ops",
                "tools": [
                  "read",
                ],
                "voice": null,
                "webhookConfigured": false,
              },
              {
                "duties": [],
                "handle": "@pm",
                "id": "pm",
                "name": "@pm",
                "role": "Fixture pm",
                "tools": [
                  "read",
                ],
                "voice": null,
                "webhookConfigured": false,
              },
            ],
          },
          "status": 200,
        },
        "undo": {
          "body": {
            "entry": {
              "at": "<time>",
              "charsDelta": -1,
              "created": false,
              "id": "<id>",
              "layer": "global",
              "relPath": "PROFILE.md",
              "source": "edit",
              "threadId": null,
              "undone": true,
            },
          },
          "status": 200,
        },
        "undoneFile": {
          "body": {
            "content": "# Fixture profile
      ",
            "exists": true,
            "layer": "global",
            "path": "PROFILE.md",
            "workspaceId": "global",
          },
          "status": 200,
        },
      }
    `);
  });

  it("smoke-tests Draft ADR and Update STATE in a temporary brain", async () => {
    const s = await start();
    const draft = { title: "Use a local fixture", context: "Verify the route.", decision: "Use a throwaway directory." };
    const state = { done: ["Draft decision"], next: ["Run QA"], openQuestions: ["Ready?"] };
    const capturedAdr = await s.request("context/capture", s.json("POST", { kind: "adr", ...draft }));
    const { adr } = await capturedAdr.clone().json() as { adr: { path: string } };
    expect({
      captureAdr: await s.read(capturedAdr),
      directAdr: await s.post("context/adr", { ...draft, title: "Record one more decision" }),
      captureState: await s.post("context/capture", { kind: "state", ...state }),
      directState: await s.post("context/state", { ...state, inFlight: ["QA"] })
    }).toMatchInlineSnapshot(`
      {
        "captureAdr": {
          "body": {
            "adr": {
              "filename": "0001-use-a-local-fixture.md",
              "number": 1,
              "path": "adr/0001-use-a-local-fixture.md",
            },
            "assisted": false,
            "kind": "adr",
            "summary": {
              "adrsCount": 1,
              "decisionsCount": 0,
              "ideasCount": 0,
              "lastUpdated": null,
              "lessonsCount": 0,
              "openQuestionsCount": 0,
              "stateHeadline": "No active state yet",
            },
            "workspaceId": "global",
          },
          "status": 201,
        },
        "captureState": {
          "body": {
            "assisted": false,
            "kind": "state",
            "state": "# State

      Updated: <time>

      ## Done
      - Draft decision

      Older entries and full text: \`docs/archive/state-log.md\`

      ## In flight
      - None

      ## Next
      - Run QA

      ## Open questions
      - Ready?
      ",
            "summary": {
              "adrsCount": 2,
              "decisionsCount": 0,
              "ideasCount": 0,
              "lastUpdated": "<time>",
              "lessonsCount": 0,
              "openQuestionsCount": 1,
              "stateHeadline": "Run QA",
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
        "directAdr": {
          "body": {
            "filename": "0002-record-one-more-decision.md",
            "number": 2,
            "path": "adr/0002-record-one-more-decision.md",
            "workspaceId": "global",
          },
          "status": 201,
        },
        "directState": {
          "body": {
            "state": "# State

      Updated: <time>

      ## Done
      - Draft decision

      Older entries and full text: \`docs/archive/state-log.md\`

      ## In flight
      - QA

      ## Next
      - Run QA

      ## Open questions
      - Ready?
      ",
            "summary": {
              "adrsCount": 2,
              "decisionsCount": 0,
              "ideasCount": 0,
              "lastUpdated": "<time>",
              "lessonsCount": 0,
              "openQuestionsCount": 1,
              "stateHeadline": "QA",
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
      }
    `);
    expect(await fs.readFile(path.join(s.brainDir, adr.path), "utf8")).toContain(draft.decision);
    expect(await fs.readFile(path.join(s.brainDir, "STATE.md"), "utf8")).toContain("- QA");
  });

  it("smoke-tests Sync Brain against a temporary git repository", async () => {
    const identity = { personalGitName: "Fixture Developer", personalGitEmail: "fixture@example.invalid" };
    const s = await start(identity);
    const git = (args: string[]) => runGit(args, { cwd: s.brainDir });
    await git(["init", "-b", "main"]);
    await git(["config", "user.name", identity.personalGitName]);
    await git(["config", "user.email", identity.personalGitEmail]);
    await fs.writeFile(path.join(s.brainDir, "AGENTS.md"), "# Fixture brain\n");
    await git(["add", "AGENTS.md"]);
    await git(["commit", "-m", "Initialize fixture"]);
    await fs.writeFile(path.join(s.brainDir, "STATE.md"), "# State\n\n- Updated\n");

    const before = await s.get("brain/sync");
    const badAction = await s.post("brain/sync", { action: "invalid" });
    const synced = await s.post("brain/sync", { action: "sync", confirmPush: false, commitMessage: "Sync fixture" });
    const { commitSha, pushSkippedReason, ...result } = synced.body as { commitSha: string; pushSkippedReason: string };
    expect(pushSkippedReason).toMatch(/^No origin remote configured in BRAIN_DIR/);
    expect(commitSha).toBe((await git(["rev-parse", "--short", "HEAD"])).stdout.trim());
    expect({ before, badAction, synced: { ...synced, body: result } }).toMatchInlineSnapshot(`
      {
        "badAction": {
          "body": {
            "error": "action must be 'status', 'pull', 'push', or 'sync'",
          },
          "status": 400,
        },
        "before": {
          "body": {
            "status": {
              "ahead": 0,
              "behind": 0,
              "blockedNonMarkdown": [],
              "brainDir": "<tmp>/brain",
              "branch": "main",
              "clean": false,
              "isGitRepo": true,
              "markdownChanges": [
                {
                  "additions": 3,
                  "deletions": 0,
                  "path": "STATE.md",
                  "staged": false,
                  "status": "?",
                  "unstaged": false,
                  "untracked": true,
                },
              ],
              "remoteConfigured": false,
              "remoteName": null,
              "remoteOwnerAllowed": false,
              "remoteUrl": null,
            },
          },
          "status": 200,
        },
        "synced": {
          "body": {
            "action": "sync",
            "committed": true,
            "pulled": false,
            "pushed": false,
            "status": {
              "ahead": 0,
              "behind": 0,
              "blockedNonMarkdown": [],
              "brainDir": "<tmp>/brain",
              "branch": "main",
              "clean": true,
              "isGitRepo": true,
              "markdownChanges": [],
              "remoteConfigured": false,
              "remoteName": null,
              "remoteOwnerAllowed": false,
              "remoteUrl": null,
            },
          },
          "status": 200,
        },
      }
    `);
    expect((await git(["show", "HEAD:STATE.md"])).stdout).toContain("- Updated");
  });

  it("keeps decisions, lessons, review items and learning metrics", async () => {
    const s = await start();
    const item = await s.request("review-items", s.json("POST", {
      kind: "idea", title: "Pending idea", payload: { body: "A preview." }
    }));
    const { item: { id } } = await item.clone().json() as { item: { id: string } };
    expect({
      addDecision: await s.post("decisions", { topic: "Parity", decision: "Capture the response.", source: "fixture" }),
      decisions: await s.get("decisions?status=all"),
      history: await s.get("decisions/history?topic=Parity"),
      addLesson: await s.post("lessons", { title: "Scope", lesson: "Use temporary fixtures.", source: "fixture" }),
      lessons: await s.get("lessons"),
      addEvalCase: await s.post("lessons/eval-cases", { kind: "control", caseId: "fixture-case", title: "Fixture", symptom: "An unexpected change" }),
      versions: await s.get("lessons/versions"),
      missingRollback: await s.post("lessons/versions/missing/rollback"),
      addReviewItem: await s.read(item),
      reviewItems: await s.get("review-items?workspaceId=global"),
      wrongEvalKind: await s.post("review-items/" + id + "/evaluate"),
      missingApprove: await s.post("review-items/missing/approve"),
      missingGraduate: await s.post("review-items/missing/graduate"),
      drop: await s.post("review-items/" + id + "/drop"),
      dropAgain: await s.post("review-items/" + id + "/drop"),
      metrics: await s.get("learning/metrics?workspaceId=global")
    }).toMatchInlineSnapshot(`
      {
        "addDecision": {
          "body": {
            "record": {
              "changeSummary": null,
              "date": "<date>",
              "decision": "Capture the response.",
              "filename": "<date>-parity.md",
              "id": "<date>-parity",
              "path": "decisions/<date>-parity.md",
              "source": "fixture",
              "status": "current",
              "supersededBy": null,
              "supersedes": null,
              "topic": "Parity",
              "topicSlug": "parity",
              "why": "Recorded in hub.",
            },
            "summary": {
              "adrsCount": 0,
              "decisionsCount": 1,
              "ideasCount": 0,
              "lastUpdated": null,
              "lessonsCount": 0,
              "openQuestionsCount": 0,
              "stateHeadline": "No active state yet",
            },
            "workspaceId": "global",
          },
          "status": 201,
        },
        "addEvalCase": {
          "body": {
            "evalCase": {
              "caseId": "fixture-case",
              "expectedSignals": [],
              "journey": "global",
              "kind": "control",
              "mustPreserveTokens": [],
              "proofReceiptRef": null,
              "protectedJourneys": [],
              "source": "fixture",
              "symptom": "An unexpected change",
              "title": "Fixture",
            },
          },
          "status": 201,
        },
        "addLesson": {
          "body": {
            "record": {
              "context": null,
              "date": "<date>",
              "filename": "<date>-scope.md",
              "id": "<date>-scope",
              "lesson": "Use temporary fixtures.",
              "path": "lessons/<date>-scope.md",
              "source": "fixture",
              "title": "Scope",
            },
            "summary": {
              "adrsCount": 0,
              "decisionsCount": 1,
              "ideasCount": 0,
              "lastUpdated": null,
              "lessonsCount": 1,
              "openQuestionsCount": 0,
              "stateHeadline": "No active state yet",
            },
            "workspaceId": "global",
          },
          "status": 201,
        },
        "addReviewItem": {
          "body": {
            "item": {
              "createdAt": "<time>",
              "id": "<id>",
              "kind": "idea",
              "origin": "distill",
              "payload": {
                "body": "A preview.",
              },
              "proposedBy": null,
              "resolvedAt": null,
              "sourceMessageId": null,
              "status": "pending",
              "threadId": null,
              "title": "Pending idea",
              "workspaceId": "global",
            },
          },
          "status": 201,
        },
        "decisions": {
          "body": {
            "decisions": [
              {
                "changeSummary": null,
                "date": "<date>",
                "decision": "Capture the response.",
                "filename": "<date>-parity.md",
                "historyCount": 1,
                "id": "<date>-parity",
                "path": "decisions/<date>-parity.md",
                "source": "fixture",
                "status": "current",
                "supersededBy": null,
                "supersededCount": 0,
                "supersedes": null,
                "topic": "Parity",
                "topicSlug": "parity",
                "why": "Recorded in hub.",
              },
            ],
            "source": {
              "kind": "dir",
              "path": "decisions",
              "role": "decisions",
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
        "drop": {
          "body": {
            "item": {
              "createdAt": "<time>",
              "id": "<id>",
              "kind": "idea",
              "origin": "distill",
              "payload": {
                "body": "A preview.",
              },
              "proposedBy": null,
              "resolvedAt": "<time>",
              "sourceMessageId": null,
              "status": "dropped",
              "threadId": null,
              "title": "Pending idea",
              "workspaceId": "global",
            },
          },
          "status": 200,
        },
        "dropAgain": {
          "body": {
            "error": "Review item <id> is already dropped",
          },
          "status": 409,
        },
        "history": {
          "body": {
            "records": [
              {
                "changeSummary": null,
                "date": "<date>",
                "decision": "Capture the response.",
                "filename": "<date>-parity.md",
                "id": "<date>-parity",
                "path": "decisions/<date>-parity.md",
                "source": "fixture",
                "status": "current",
                "supersededBy": null,
                "supersedes": null,
                "topic": "Parity",
                "topicSlug": "parity",
                "why": "Recorded in hub.",
              },
            ],
            "topic": "Parity",
            "workspaceId": "global",
          },
          "status": 200,
        },
        "lessons": {
          "body": {
            "lessons": [
              {
                "context": null,
                "date": "<date>",
                "filename": "<date>-scope.md",
                "id": "<date>-scope",
                "lesson": "Use temporary fixtures.",
                "path": "lessons/<date>-scope.md",
                "source": "fixture",
                "title": "Scope",
              },
            ],
            "source": {
              "kind": "dir",
              "path": "lessons",
              "role": "lessons",
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
        "metrics": {
          "body": {
            "metrics": {
              "firstPassVerifyCount": 0,
              "frictionCount": 0,
              "graduatedCheckCount": 0,
            },
            "workspaceId": "global",
          },
          "status": 200,
        },
        "missingApprove": {
          "body": {
            "error": "Unknown review item: missing",
          },
          "status": 404,
        },
        "missingGraduate": {
          "body": {
            "error": "Unknown review item: missing",
          },
          "status": 404,
        },
        "missingRollback": {
          "body": {
            "error": "Unknown lesson version: missing",
          },
          "status": 404,
        },
        "reviewItems": {
          "body": {
            "items": [
              {
                "createdAt": "<time>",
                "id": "<id>",
                "kind": "idea",
                "origin": "distill",
                "payload": {
                  "body": "A preview.",
                },
                "proposedBy": null,
                "resolvedAt": null,
                "sourceMessageId": null,
                "status": "pending",
                "threadId": null,
                "title": "Pending idea",
                "workspaceId": "global",
              },
            ],
            "workspaceId": "global",
          },
          "status": 200,
        },
        "versions": {
          "body": {
            "active": [],
            "evalCases": [
              {
                "caseId": "fixture-case",
                "expectedSignals": [],
                "journey": "global",
                "kind": "control",
                "mustPreserveTokens": [],
                "proofReceiptRef": null,
                "protectedJourneys": [],
                "source": "fixture",
                "symptom": "An unexpected change",
                "title": "Fixture",
              },
              {
                "caseId": "control:invariant-proof-gate",
                "journey": "global",
                "kind": "control",
                "mustPreserveTokens": [
                  "vitest",
                  "proof",
                  "qa-script",
                  "review",
                  "typecheck",
                  "lint",
                  "test",
                ],
                "protectedJourneys": [
                  "global",
                ],
                "source": "builtin",
                "symptom": "verification gate control",
                "title": "Preserve frozen red-first proof, unit tests, and Claude review gate",
              },
              {
                "caseId": "control:invariant-protected-paths",
                "journey": "global",
                "kind": "control",
                "mustPreserveTokens": [
                  "state.md",
                  "agents.md",
                  "guardrails.ts",
                  ".env",
                  ".hub",
                  "auth.ts",
                ],
                "protectedJourneys": [
                  "global",
                ],
                "source": "builtin",
                "symptom": "guardrail boundary control",
                "title": "Preserve protected infrastructure paths and size guardrails",
              },
            ],
            "maxRules": 3,
            "maxTokens": 500,
            "versions": [],
            "workspaceId": "global",
          },
          "status": 200,
        },
        "wrongEvalKind": {
          "body": {
            "error": "Only lesson review items support frozen case evaluation",
          },
          "status": 400,
        },
      }
    `);
  });

  it("keeps brain digest visibility, validation, read-only lint and Grok pack availability", async () => {
    const s = await start();
    expect({
      pack: await s.get("brain/grok-pack"),
      digest: await s.get("brain/digest?force=1"),
      seen: await s.post("brain/digest/seen", { shown: 2 }),
      undoMissingKey: await s.post("brain/digest/undo"),
      undoUnknown: await s.post("brain/digest/undo", { actionId: "missing" }),
      unknownAction: await s.post("brain/digest/id/unknown"),
      writeDisabled: await s.post("brain/digest/id/accept"),
      lint: await s.post("brain/lint")
    }).toMatchInlineSnapshot(`
      {
        "digest": {
          "body": {
            "cards": [],
            "done": [],
            "health": {
              "alarm": false,
              "line": "Re-explained n/a · replay n/a · hygiene n/a",
            },
            "visible": true,
            "waiting": 0,
            "week": "<date>",
            "writable": false,
          },
          "status": 200,
        },
        "lint": {
          "body": {
            "counts": {
              "cap": 0,
              "contradiction": 0,
              "expired": 0,
              "promotion": 0,
              "stale": 0,
            },
            "findings": [],
          },
          "status": 200,
        },
        "pack": {
          "body": {
            "error": "No Grok-safe copy yet: the brain has no compiled core.md.",
          },
          "status": 404,
        },
        "seen": {
          "body": {
            "ok": true,
          },
          "status": 200,
        },
        "undoMissingKey": {
          "body": {
            "error": "actionId is required",
          },
          "status": 400,
        },
        "undoUnknown": {
          "body": {
            "error": "Writing into the brain is off on this hub.",
          },
          "status": 409,
        },
        "unknownAction": {
          "body": {
            "error": "Unknown digest action",
          },
          "status": 404,
        },
        "writeDisabled": {
          "body": {
            "error": "Writing into the brain is off on this hub.",
          },
          "status": 409,
        },
      }
    `);
  });

  it("keeps the disabled research responses", async () => {
    const s = await start();
    expect({
      runs: await s.get("research/runs"),
      check: await s.post("research/check"),
      readCheck: await s.get("research/check/check-fixture"),
      collect: await s.post("research/runs/fixture/collect"),
      decide: await s.post("research/runs/fixture/decide"),
      asset: await s.get("research/runs/fixture/assets/plot.svg")
    }).toMatchInlineSnapshot(`
      {
        "asset": {
          "body": {
            "error": "Deep Research is disabled",
          },
          "status": 404,
        },
        "check": {
          "body": {
            "error": "Deep Research is disabled",
          },
          "status": 404,
        },
        "collect": {
          "body": {
            "error": "Deep Research is disabled",
          },
          "status": 404,
        },
        "decide": {
          "body": {
            "error": "Deep Research is disabled",
          },
          "status": 404,
        },
        "readCheck": {
          "body": {
            "error": "Deep Research is disabled",
          },
          "status": 404,
        },
        "runs": {
          "body": {
            "enabled": false,
            "runs": [],
            "weeklyRuns": 0,
          },
          "status": 200,
        },
      }
    `);
  });

  it("keeps research checks, run actions and protected asset responses with offline fixtures", async () => {
    const now = "2026-12-14T12:00:00.000Z";
    const s = await start({
      grokDrop: {
        repo: "fixture/hub-drop", token: "fixture-token", replies: false,
        fetch: async () => new Response(null, { status: 404 })
      },
      research: {
        webhookUrl: "https://example.invalid/fixture", webhookSecret: "fixture",
        fetch: async () => ({ ok: true, status: 202, statusText: "Accepted" }),
        now: () => Date.parse(now), autoDecisionTurn: false, autoPr: false
      }
    });
    s.db.researchRuns.create({
      id: "fixture", workspaceId: "global", threadId: null, messageId: null, sentBy: "claude",
      title: "Parity report", depth: "standard", area: "ux", topic: "parity", parent: null,
      agentPrompt: "Read the fixture.", sentPrompt: "Read the fixture.", briefIncluded: false
    }, now);
    const check = await s.post("research/check");
    const waiting = await s.post("research/runs/fixture/decide");
    const stagedPath = path.join(s.root, "report");
    const assetDir = path.join(stagedPath, "assets");
    await fs.mkdir(assetDir, { recursive: true });
    await fs.writeFile(path.join(assetDir, "plot.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await fs.symlink("plot.svg", path.join(assetDir, "link.svg"));
    s.db.researchRuns.update("fixture", { status: "ready", stagedPath, decisionMessageId: "decision-fixture" }, now);
    const asset = await s.request("research/runs/fixture/assets/plot.svg");
    const assetHeaders = ["content-type", "content-length", "content-security-policy", "x-content-type-options", "cache-control"];
    expect({
      runs: await s.get("research/runs?threadId=fixture"),
      missingThread: await s.get("research/runs"),
      check,
      readCheck: await s.get("research/check/check-fixture"),
      invalidCheck: await s.get("research/check/invalid"),
      missingCollect: await s.post("research/runs/missing/collect"),
      readyCollect: await s.post("research/runs/fixture/collect"),
      waiting,
      decided: await s.post("research/runs/fixture/decide"),
      invalidAsset: await s.get("research/runs/fixture/assets/invalid.txt"),
      missingAsset: await s.get("research/runs/fixture/assets/missing.svg"),
      symlink: await s.get("research/runs/fixture/assets/link.svg"),
      asset: {
        status: asset.status,
        headers: Object.fromEntries(assetHeaders.map((header) => [header, asset.headers.get(header)])),
        text: await asset.text()
      }
    }).toMatchInlineSnapshot(`
      {
        "asset": {
          "headers": {
            "cache-control": "private, max-age=3600",
            "content-length": "41",
            "content-security-policy": "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: blob:;",
            "content-type": "image/svg+xml",
            "x-content-type-options": "nosniff",
          },
          "status": 200,
          "text": "<svg xmlns="http://www.w3.org/2000/svg"/>",
        },
        "check": {
          "body": {
            "error": null,
            "id": "<check-id>",
            "ok": true,
          },
          "status": 200,
        },
        "decided": {
          "body": {
            "decisionMessageId": "decision-fixture",
            "outcome": "done",
          },
          "status": 200,
        },
        "invalidAsset": {
          "body": {
            "error": "Invalid research asset name",
          },
          "status": 400,
        },
        "invalidCheck": {
          "body": {
            "error": "Invalid connection check id",
          },
          "status": 400,
        },
        "missingAsset": {
          "body": {
            "error": "Research asset file not found",
          },
          "status": 404,
        },
        "missingCollect": {
          "body": {
            "error": "Unknown research run: missing",
          },
          "status": 404,
        },
        "missingThread": {
          "body": {
            "error": "threadId is required",
          },
          "status": 400,
        },
        "readCheck": {
          "body": {
            "answered": false,
            "id": "check-fixture",
          },
          "status": 200,
        },
        "readyCollect": {
          "body": {
            "run": {
              "agentPrompt": "Read the fixture.",
              "area": "ux",
              "briefIncluded": false,
              "chatUrl": null,
              "claimsCount": null,
              "claimsError": null,
              "createdAt": "<time>",
              "decisionMessageId": "decision-fixture",
              "depth": "standard",
              "error": null,
              "finishedAt": null,
              "folder": null,
              "id": "fixture",
              "ledgerPrefix": null,
              "messageId": null,
              "nextCollectAt": null,
              "note": null,
              "outputId": null,
              "parent": null,
              "planSeen": false,
              "planText": null,
              "prBranch": null,
              "prError": null,
              "prNumber": null,
              "prStatus": null,
              "prUrl": null,
              "researchSeenAt": null,
              "retryAnchorAt": null,
              "sentBy": "claude",
              "sentPrompt": "Read the fixture.",
              "stagedPath": "<tmp>/report",
              "startedAt": null,
              "status": "ready",
              "threadId": null,
              "title": "Parity report",
              "topic": "parity",
              "updatedAt": "<time>",
              "wakes": [],
              "workspaceId": "global",
            },
            "weeklyRuns": 0,
          },
          "status": 200,
        },
        "runs": {
          "body": {
            "enabled": true,
            "problem": null,
            "runs": [],
            "weeklyRuns": 0,
          },
          "status": 200,
        },
        "symlink": {
          "body": {
            "error": "Asset must be a regular file",
          },
          "status": 403,
        },
        "waiting": {
          "body": {
            "error": "The report has not landed yet",
          },
          "status": 409,
        },
      }
    `);
  });
});
