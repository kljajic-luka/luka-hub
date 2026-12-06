import {
  AntigravityAdapter,
  ClaudeCodeAdapter,
  buildAntigravityChildEnv,
  buildClaudeChildEnv,
  GrokBotAdapter,
  GrokModelAdapter,
  LayeredContextStore
} from "@luka-ai-hub/core";
import { loadConfig } from "./config.js";
import path from "node:path";
import { AccountsService } from "./accounts.js";
import { authStartupWarnings } from "./auth.js";
import { createAppServer } from "./server.js";
import { WhisperServerTranscriber, resolveSocketPath } from "./transcribe.js";

async function main() {
  const config = loadConfig();
  const contextStore = new LayeredContextStore({
    brainDir: config.brainDir,
    defaultMaxChars: config.contextMaxChars
  });
  await contextStore.ensureSeeded();

  const stateDir = path.join(config.hubDir, ".hub");
  // Late-bound so the adapters and the accounts service can reference each other.
  const late: { accounts?: AccountsService } = {};

  const claudeAdapter = new ClaudeCodeAdapter({
    bin: config.claudeBin,
    personalAnthropicApiKey: config.personalAnthropicApiKey,
    claudeConfigDir: config.claudeConfigDir,
    editPermissionMode: config.claudeEditPermissionMode,
    cwd: config.hubDir,
    getSelection: () => late.accounts?.getSelection("claude") ?? {},
    onRateLimit: (snapshot) => late.accounts?.recordClaudeRateLimit(snapshot)
  });

  const antigravityAdapter = new AntigravityAdapter({
    bin: config.agyBin,
    model: config.agyModel,
    workspace: config.agyWorkspace,
    askMode: config.agyAskMode,
    editMode: config.agyEditMode,
    editSkipPermissions: config.agyEditSkipPermissions,
    // ADR 0013: every turn runs on the Google account Luka picked (its own home folder),
    // with the conversation's local files copied there first so it can resume.
    resolveAccountHome: (req) => late.accounts?.prepareAgyTurn(req.conversationId),
    getSelection: () => late.accounts?.getSelection("antigravity") ?? {}
  });

  const claudeIsolated = !claudeAdapter.configError();
  const accounts = new AccountsService({
    stateDir,
    agyBin: config.agyBin,
    // Each Google account's own login (its home folder), never an API key.
    agyEnv: (home) => buildAntigravityChildEnv(process.env, { home }),
    claudeBin: config.claudeBin,
    // Only ever the personal CLAUDE_CONFIG_DIR; never the host default ~/.claude.
    claudeEnv: claudeIsolated
      ? () =>
          buildClaudeChildEnv(process.env, {
            personalAnthropicApiKey: config.personalAnthropicApiKey,
            claudeConfigDir: config.claudeConfigDir
          })
      : undefined,
    claudeProbe: claudeIsolated
      ? async () => {
          const res = await claudeAdapter.send({
            prompt: "Reply with the single word OK.",
            model: "haiku",
            effort: "low",
            executionMode: "ask",
            cwd: stateDir
          });
          if (res.error) throw new Error(res.error);
        }
      : undefined
  });
  late.accounts = accounts;

  const grokBotAdapter = new GrokBotAdapter({
    hubDir: config.hubDir,
    webhookUrl: config.grokBotWebhookUrl,
    webhookSecret: config.grokBotWebhookSecret,
    personaWebhookUrls: config.grokPersonaWebhookUrls
  });

  const grokModelAdapter = new GrokModelAdapter({
    apiKey: config.xaiApiKey
  });

  const transcriber = config.voiceEnabled
    ? new WhisperServerTranscriber({
        bin: config.whisperBin,
        modelPath: config.whisperModel,
        socketPath: resolveSocketPath(path.join(config.hubDir, ".hub")),
        language: config.whisperLanguage,
        prompt: config.whisperPrompt || undefined,
        idleMs: config.whisperIdleMs
      })
    : undefined;

  const { server, db } = createAppServer({
    adapters: [claudeAdapter, antigravityAdapter, grokBotAdapter, grokModelAdapter],
    contextStore,
    grokBotAdapter,
    expectedGithubUser: config.expectedGithubUser,
    personalGitName: config.personalGitName,
    personalGitEmail: config.personalGitEmail,
    cloudflareMcpUrl: config.cloudflareMcpUrl,
    hubToken: config.hubToken,
    tailscaleAllowedUser: config.tailscaleAllowedUser,
    trustTailscaleHeader: config.trustTailscaleHeader,
    allowedHosts: config.allowedHosts,
    alwaysEdit: config.alwaysEdit,
    hubDir: config.hubDir,
    dbPath: config.dbPath,
    brainDir: config.brainDir,
    projectsRoot: config.projectsRoot,
    extraAllowedRoots: [config.hubDir],
    workspaceRepos: config.workspaceRepos,
    contextMaxChars: config.contextMaxChars,
    webDistDir: config.webDistDir,
    transcriber,
    accounts
  });

  server.listen(config.port, config.host, () => {
    console.log(
      `[luka-ai-hub] server listening on http://${config.host}:${config.port} (brainDir=${config.brainDir}, projectsRoot=${config.projectsRoot})`
    );
    if (config.host !== "127.0.0.1" && config.host !== "::1" && !config.hubToken) {
      console.warn(
        "[luka-ai-hub] WARNING: binding beyond loopback without HUB_TOKEN set!"
      );
    }
    for (const warning of authStartupWarnings(config)) {
      console.warn(`[luka-ai-hub] WARNING: ${warning}`);
    }
  });

  // Never leave a whisper-server child behind, however the hub exits.
  process.on("exit", () => transcriber?.close());

  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      transcriber?.close();
      server.close(() => {
        db.close();
        process.exit(0);
      });
    });
  }
}

void main();
