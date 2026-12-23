import { ClaudeConnection } from "./claudeConnection.js";
import { liveClaudeUsage } from "./claudeKickoff.js";
import {
  agyImageStagingRoot,
  AntigravityAdapter,
  ClaudeCodeAdapter,
  CodexAdapter,
  buildAntigravityChildEnv,
  buildClaudeChildEnv,
  ensurePersonalGhWrapper,
  ensureSafeGitPrePushHook,
  GrokBotAdapter,
  GrokModelAdapter,
  hubProtectedFiles,
  LayeredContextStore,
  probeAntigravityCapabilities,
  probeClaudeCapabilities,
  probeCodexCapabilities
} from "@luka-ai-hub/core";
import { grokDropMode, loadConfig } from "./infra/config.js";
import os from "node:os";
import path from "node:path";
import { codexTurn, isolated, personalEnv, readCodex } from "./kickoffTurns.js";
import { AccountsService } from "./accounts.js";
import { createAttachmentIdentityResolver } from "./attachments/identities.js";
import { BrainDeliveryService } from "./brainDelivery.js";
import { createClaudeTurn, createCodexTurn } from "./autoRun/agentTurn.js";
import { listenOnPrivateSocket, loadOrCreateHubToken } from "./infra/listeners.js";
import { createMacTailscaleServeVerifier } from "./infra/tailscaleAuth.js";
import { createAppServer } from "./server.js";
import { WhisperServerTranscriber, resolveSocketPath } from "./transcribe.js";
import { LlamaServerModel, LocalComputeLock } from "./localModel.js";
import { NtfyPushSender } from "./watch/push.js";
import { WatchService, parseBriefTime } from "./watch/service.js";
import { WatchStore } from "./watch/store.js";
import { AutoRunLedger } from "./autoRun/ledger.js";
import { autoRunDigest } from "./watch/brief.js";
import { DEFAULT_UPDATE_TIME, detectSupervisor, RESTART_EXIT_CODE } from "./selfUpdate.js";
import { readReceipt } from "./updateReceipt.js";
import { retireSweepLaunchdJobs } from "./company/launchd.js";
import { DEFAULT_SWEEP_TIME, formatClock, parseClock } from "./company/scheduler.js";
import { companyTargets } from "./company/targets.js";
import { projectDigest, type ProjectDigest } from "./company/digest.js";
import { RepoGuardStore } from "./repoGuard.js";

async function main() {
  const config = loadConfig();
  // Keep the proxy credential in the daemon config and out of child environments.
  delete process.env.TAILSCALE_PROXY_SECRET;
  const stateDir = path.join(config.hubDir, ".hub");
  const hubToken = await loadOrCreateHubToken(stateDir, config.hubToken);
  const verifyTailscaleServe = config.trustTailscaleHeader && !config.tailscaleProxySecret
    ? createMacTailscaleServeVerifier()
    : undefined;
  const contextStore = new LayeredContextStore({
    brainDir: config.brainDir,
    defaultMaxChars: config.contextMaxChars
  });
  await contextStore.ensureSeeded();

  const gitGuardHooksDir = path.join(stateDir, "git-hooks");
  ensureSafeGitPrePushHook(gitGuardHooksDir, config.expectedGithubUser);
  const personalGhConfigDir = path.join(os.homedir(), ".config", "gh");
  const ghShimDir = path.join(stateDir, "bin");
  const ghShimPath = ensurePersonalGhWrapper(ghShimDir, {
    hostHome: os.homedir(),
    personalGhConfigDir
  });
  // Late-bound so the adapters and the accounts service can reference each other.
  const late: { accounts?: AccountsService } = {};
  // ADR 0051 decision 4: a repo's own hooks and MCP servers run in hub turns only once allowed.
  const repoGuard = new RepoGuardStore({
    file: path.join(stateDir, "repo-guard.json"),
    trustedRoots: config.trustedRepos
  });

  // ADR 0051 decision 5: the brain compiled into each engine's own place, once per change.
  const brainDelivery = new BrainDeliveryService({
    brainDir: config.brainDir,
    claudeConfigDir: config.claudeConfigDir,
    codexHome: process.env.CODEX_HOME,
    // A scratch hub on Luka's real sign-ins (a rehearsal) compiles a brain folder of its own:
    // HUB_BRAIN_REFRESH=off keeps it from ever rewriting the copies installed in his home.
    refreshInstalled: process.env.HUB_BRAIN_REFRESH?.trim().toLowerCase() !== "off"
  });

  // ADR 0042 decision 12: hub turns never change core.md or a CLI settings file.
  const protectedFiles = hubProtectedFiles({
    brainDir: config.brainDir,
    claudeConfigDir: config.claudeConfigDir,
    codexHome: process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
    home: os.homedir()
  });

  const connection = config.claudeConfigDir === path.join(os.homedir(), ".claude-personal")
    ? new ClaudeConnection({
        home: os.homedir(), dir: config.claudeConfigDir, stateDir,
        bin: config.claudeBin === "claude" ? path.join(os.homedir(), ".local/bin/claude") : config.claudeBin
      }) : undefined;
  const personalLogin = {
    checkPersonalLogin: async () => !!connection && !config.personalAnthropicApiKey && await connection.allowed(),
    onLoginRejected: () => connection?.reject()
  };
  const claudeAdapter = new ClaudeCodeAdapter({
    ...personalLogin,
    bin: config.claudeBin,
    personalAnthropicApiKey: config.personalAnthropicApiKey,
    claudeConfigDir: config.claudeConfigDir,
    editPermissionMode: config.claudeEditPermissionMode,
    cwd: config.hubDir,
    allowPrWorkflow: true,
    personalGhConfigDir,
    gitGuardHooksDir,
    getSelection: () => late.accounts?.getSelection("claude") ?? {},
    onRateLimit: (snapshot) => late.accounts?.recordClaudeRateLimit(snapshot),
    resolveRepoGuard: (req, cwd) => repoGuard.prepareThreadTurn(cwd, req.threadId),
    resolveSystemPromptFile: async () => (await brainDelivery.forAgent("claude")).systemPromptFile,
    protectedFiles,
    onGuardAlerts: (alerts) => {
      for (const alert of alerts) console.warn(`[claude guard] ${alert.title}: ${alert.line}`);
    }
  });
  // Read `claude --help` now, so a `--bare` alarm is on Needs you before the first turn.
  if (!claudeAdapter.configError()) void claudeAdapter.probeCli();

  const antigravityAdapter = new AntigravityAdapter({
    bin: config.agyBin,
    model: config.agyModel,
    workspace: config.agyWorkspace,
    askMode: config.agyAskMode,
    editMode: config.agyEditMode,
    editSkipPermissions: config.agyEditSkipPermissions,
    allowPrWorkflow: true,
    personalGhConfigDir,
    gitGuardHooksDir,
    ghShimDir: ghShimPath ? ghShimDir : undefined,
    imageStagingRoot: agyImageStagingRoot(config.hubDir),
    // ADR 0013: every turn runs on the Google account Luka picked (its own home folder),
    // with the conversation's local files copied there first so it can resume.
    resolveAccountHome: (req) => late.accounts?.prepareAgyTurnAsync(req.conversationId),
    getSelection: () => late.accounts?.getSelection("antigravity") ?? {}
  });

  // ADR 0051 A01: Codex on Luka's own ChatGPT sign-in, one app-server per turn. Pick-by-hand
  // only (not in the router's automatic choices). The binary is checked, never its auth file.
  const codexAdapter = config.codexEnabled
    ? new CodexAdapter({
        bin: config.codexBin,
        cwd: config.hubDir,
        allowPrWorkflow: true,
        personalGhConfigDir,
        gitGuardHooksDir,
        ghShimDir: ghShimPath ? ghShimDir : undefined,
        getSelection: () => late.accounts?.getSelection("codex") ?? {},
        onRateLimit: (snapshot) => late.accounts?.recordCodexRateLimit(snapshot),
        // ADR 0057 slice b2: the next turn's child waits, signed in and checked, sending nothing.
        startAhead: config.codexAhead,
        onAheadDrop: (threadId, reason) => {
          if (reason === "inputs_changed" || reason === "account_changed") {
            console.warn(`[luka-ai-hub] Codex child started ahead for thread ${threadId} was not used: ${reason}`);
          }
        }
      })
    : undefined;
  const codexInstalled = codexAdapter ? await codexAdapter.available() : false;

  // A separate official profile keeps global AGENTS.md and user plugins out.
  // Only the CLI owns its login. Never copy credentials between profiles.
  const quotaCodex = codexInstalled ? new CodexAdapter({
    bin: config.codexBin,
    baseEnv: { ...personalEnv(process.env), CODEX_HOME: path.join(os.homedir(), ".codex-quota") }
  }) : undefined;
  const claudeIsolated = !claudeAdapter.configError();
  const accounts = new AccountsService({
    stateDir,
    agyBin: config.agyBin,
    // Each Google account's own login (its home folder), never an API key.
    agyEnv: (home) => buildAntigravityChildEnv(process.env, { home }),
    claudeBin: config.claudeBin,
    statusLineFile: config.statusLineFile,
    // Only ever the personal CLAUDE_CONFIG_DIR; never the host default ~/.claude.
    claudeEnv: claudeIsolated
      ? () =>
          buildClaudeChildEnv(process.env, {
            personalAnthropicApiKey: config.personalAnthropicApiKey,
            claudeConfigDir: config.claudeConfigDir
          })
      : undefined,
    claudeScope: async () => connection && !config.personalAnthropicApiKey ? connection.scope() : null,
    claudeUsage: liveClaudeUsage,
    codexRead:
      codexAdapter && codexInstalled
        ? (quotaOnly) =>
            codexAdapter.withServer(async server => {
              const read = await readCodex(server, quotaOnly);
              // A fresh read of the sign-in: a child started ahead on another one goes.
              codexAdapter.noteAccountKey(read.accountKey);
              return read;
            }, stateDir)
        : undefined,
    quotaLogin: quotaCodex ? () => isolated(cwd => quotaCodex.withServer(server => readCodex(server, true), cwd)) : undefined,
    codexKickoff: quotaCodex ? (prompt, scope, guard) => codexTurn(quotaCodex, prompt, scope, guard) : undefined
  });
  late.accounts = accounts;

  // Off switch: with HUB_GROK_BOT unset or not "on", Grok Bot is not registered,
  // no webhook fires and hub-drop is never polled. Personas run on Claude/agy.
  const grokBotAdapter = config.grokBotEnabled
    ? new GrokBotAdapter({
        hubDir: config.hubDir,
        webhookUrl: config.grokBotWebhookUrl,
        webhookSecret: config.grokBotWebhookSecret,
        webhookAuthHeader: config.grokBotWebhookAuthHeader,
        personaWebhookUrls: config.grokPersonaWebhookUrls
      })
    : undefined;

  const grokModelAdapter = new GrokModelAdapter({
    apiKey: config.xaiApiKey
  });

  // ADR 0042 decision 9: whisper and the capture model take turns on the Mac mini's memory.
  const localCompute = new LocalComputeLock();
  const captureModel = new LlamaServerModel({
    bin: config.llamaServerBin,
    modelPath: config.localModelPath,
    socketPath: resolveSocketPath(path.join(config.hubDir, ".hub"), "llama.sock"),
    idleMs: config.localModelIdleMs,
    lock: localCompute
  });

  const transcriber = config.voiceEnabled
    ? new WhisperServerTranscriber({
        lock: localCompute,
        bin: config.whisperBin,
        modelPath: config.whisperModel,
        vadModelPath: config.whisperVadModel,
        socketPath: resolveSocketPath(path.join(config.hubDir, ".hub")),
        language: config.whisperLanguage,
        prompt: config.whisperPrompt || undefined,
        idleMs: config.whisperIdleMs
      })
    : undefined;

  // ADR 0024 Phase 1: the watch loop and the 07:15 brief run only on the Mac mini.
  const watchStore = config.morningBrief ? new WatchStore(config.watchDbPath) : undefined;
  const lateDb: { pendingReviewItems?: () => number; projects?: () => ProjectDigest[] } = {};
  // One ntfy sender for the brief and the auto-run pushes (ADR 0024, ADR 0027).
  const push =
    config.ntfyUrl && config.ntfyTopic
      ? new NtfyPushSender({ url: config.ntfyUrl, topic: config.ntfyTopic, token: config.ntfyToken })
      : undefined;
  const autoRunLedgerFile = path.join(stateDir, "auto-run", "ledger.json");
  const watch = watchStore
    ? new WatchService({
        store: watchStore,
        repos: config.watchRepos,
        githubToken: config.githubReadToken,
        stateRepo: config.watchStateRepo || undefined,
        statusLineFile: config.statusLineFile,
        claudeUsageFile: path.join(stateDir, "claude-usage.json"),
        outboxDir: path.join(stateDir, "outbox"),
        diskPath: config.hubDir,
        agyQuota: () => accounts.cachedAgyQuota(),
        pendingReviewItems: () => lateDb.pendingReviewItems?.() ?? 0,
        push,
        autoRuns: () => autoRunDigest(new AutoRunLedger(autoRunLedgerFile), new Date()),
        publicUrl: config.publicUrl,
        pushOpen: config.pushOpen,
        projects: () => lateDb.projects?.() ?? [],
        update: () => readReceipt(stateDir),
        briefTime: parseBriefTime(config.morningBriefTime),
        intervalMs: config.watchIntervalMinutes * 60_000,
        log: (message) => console.warn(`[luka-ai-hub] ${message}`)
      })
    : undefined;

  // Late-bound: an update restarts through the same clean shutdown as SIGTERM.
  const lifecycle: { shutdown?: (code: number) => void } = {};
  const sweepTime = parseClock(config.sweepTime, DEFAULT_SWEEP_TIME);
  const updateTime = config.autoUpdate ? parseClock(config.updateTime, DEFAULT_UPDATE_TIME) : undefined;
  const targets = companyTargets();
  // HUB_GROK_BOT serves persona replies, HUB_GROK_RESEARCH research runs (ADR 0044 decision 13).
  const dropMode = grokDropMode(config);
  if (config.grokResearchEnabled && !dropMode) {
    console.warn("[luka-ai-hub] HUB_GROK_RESEARCH is on, but HUB_DROP_REPO and HUB_DROP_GITHUB_TOKEN are not set: research runs are off");
  }
  const { app, server, db, runs, autoRun, updater, commands, proof, company, builder, stopRetroScheduler, grokDropPoller, researchService, resumeAfterReset, pictures, cancelHistoryRecovery } = createAppServer({
    adapters: [
      claudeAdapter,
      antigravityAdapter,
      ...(codexAdapter ? [codexAdapter] : []),
      ...(grokBotAdapter ? [grokBotAdapter] : []),
      grokModelAdapter
    ],
    repoGuard,
    contextStore,
    commands: { personalGhConfigDir, gitGuardHooksDir, claudeConfigDir: config.claudeConfigDir },
    grokBotAdapter,
    expectedGithubUser: config.expectedGithubUser,
    personalGitName: config.personalGitName,
    personalGitEmail: config.personalGitEmail,
    cloudflareMcpUrl: config.cloudflareMcpUrl,
    hubToken,
    tailscaleAllowedUser: config.tailscaleAllowedUser,
    trustTailscaleHeader: config.trustTailscaleHeader,
    tailscaleProxySecret: config.tailscaleProxySecret,
    verifyTailscaleServe,
    allowedHosts: config.allowedHosts,
    alwaysEdit: config.alwaysEdit,
    attachmentsEnabled: config.attachmentsEnabled,
    filesInReply: config.filesInReply,
    sottoRelay: config.sottoRelay,
    resolveAttachmentIdentities: createAttachmentIdentityResolver({
      claudeBin: config.claudeBin,
      claudeEnv: claudeIsolated
        ? () =>
            buildClaudeChildEnv(process.env, {
              personalAnthropicApiKey: config.personalAnthropicApiKey,
              claudeConfigDir: config.claudeConfigDir
            })
        : undefined,
      ...(codexAdapter && codexInstalled ? { codexBin: config.codexBin } : {}),
      agyBin: config.agyBin,
      agyEnv: () => accounts.agyTurnEnv(),
      getSelection: (agent) =>
        agent === "claude" || agent === "codex" || agent === "antigravity"
          ? accounts.getSelection(agent)
          : undefined
    }),
    probeAttachmentCapabilities: async ({ agent, executionMode, model }) => {
      if (agent === "claude") {
        const configErr = claudeAdapter.configError();
        if (configErr) throw new Error(configErr);
        if (!(await personalLogin.checkPersonalLogin())) {
          throw new Error("Check your personal Claude sign-in in Usage.");
        }
        return probeClaudeCapabilities({
          bin: config.claudeBin,
          executionMode,
          ...(model ? { model } : {}),
          claudeConfigDir: config.claudeConfigDir,
          source: "live_probe",
          visionOnly: true,
          baseEnv: config.personalAnthropicApiKey
            ? { ...process.env, PERSONAL_ANTHROPIC_API_KEY: config.personalAnthropicApiKey }
            : process.env
        });
      }
      if (agent === "codex") {
        if (!codexAdapter || !codexInstalled) {
          throw new Error("Codex CLI is not available on this hub.");
        }
        return probeCodexCapabilities({
          bin: config.codexBin,
          executionMode,
          ...(model ? { model } : {}),
          source: "live_probe",
          visionOnly: true
        });
      }
      if (agent === "antigravity") {
        const diag = await antigravityAdapter.diagnose();
        if (diag) throw new Error(diag);
        // ADR 0013: probe runs on the active Google account slot only — never switches accounts silently.
        const accountHome = await accounts.prepareAgyTurnAsync();
        return probeAntigravityCapabilities({
          bin: config.agyBin,
          executionMode,
          ...(model ? { model } : {}),
          ...(accountHome ? { accountHome } : {}),
          source: "live_probe",
          visionOnly: true
        });
      }
      throw new Error("Only claude, codex and antigravity live probes are supported");
    },
    threadNaming: process.env.HUB_THREAD_NAMES !== "off",
    hubDir: config.hubDir,
    dbPath: config.dbPath,
    brainDir: config.brainDir,
    brainDelivery,
    // The live hub is the one place that files Say-Back records into ~/luka-brain.
    brainCapture: {
      model: captureModel,
      modelName: "Qwen3.5-9B Q4_K_M (llama-server)",
      fileProvisional: config.brainCaptureFiling,
      quietMinutes: config.sayBackQuietMinutes
    },
    projectsRoot: config.projectsRoot,
    extraAllowedRoots: [config.hubDir],
    workspaceRepos: config.workspaceRepos,
    contextMaxChars: config.contextMaxChars,
    webDistDir: config.webDistDir,
    transcriber,
    accounts,
    connection,
    watch,
    push,
    publicUrl: config.publicUrl,
    pushOpen: config.pushOpen,
    retroScheduler: process.env.HUB_RETRO !== "off",
    autonomousTurnBudget: config.autonomousTurnBudget,
    ...(config.autoRuns
      ? {
          autoRun: {
            repoDir: config.hubDir,
            stateDir,
            agyBin: config.agyBin,
            agyMode: config.agyEditMode,
            // ADR 0053: Luka's personal Claude as a lane of its own, on the same login as his threads.
            claudeLane: {
              configured: () => !claudeAdapter.configError() && !config.personalAnthropicApiKey && Boolean(connection?.readySync()),
              available: () => claudeAdapter.available(),
              signedIn: async () => !claudeAdapter.configError() && (await personalLogin.checkPersonalLogin()),
              turn: createClaudeTurn({
                claude: {
                  ...personalLogin,
                  bin: config.claudeBin,
                  personalAnthropicApiKey: config.personalAnthropicApiKey,
                  claudeConfigDir: config.claudeConfigDir,
                  protectedFiles,
                  onRateLimit: (snapshot) => late.accounts?.recordClaudeRateLimit(snapshot),
                  // Nobody is there to answer, so it asks nothing: what Luka hasn't allowed stays off.
                  resolveRepoGuard: (_req, cwd) => repoGuard.prepareThreadTurn(cwd, undefined)
                }
              })
            },
            // ADR 0057 slice e: Codex as a seat on Luka's own ChatGPT sign-in, only while its switch is on
            // (off by default). The CLI owns the login: the hub reads no auth file and passes no key.
            ...(codexAdapter && codexInstalled
              ? {
                  codexLane: {
                    configured: () => accounts.codexSignedInSeen() !== false,
                    available: () => codexAdapter.available(),
                    signedIn: () => accounts.codexSignedIn(),
                    turn: createCodexTurn({
                      codex: {
                        bin: config.codexBin,
                        personalGhConfigDir,
                        gitGuardHooksDir,
                        ghShimDir: ghShimPath ? ghShimDir : undefined,
                        onRateLimit: (snapshot) => late.accounts?.recordCodexRateLimit(snapshot)
                      }
                    })
                  }
                }
              : {}),
            push,
            publicUrl: config.publicUrl,
            pushOpen: config.pushOpen,
            ciPollMs: config.autoRunCiPollSeconds * 1000,
            ...(config.autoRunForceDryRun ? { forceDryRun: true } : {}),
            log: (message: string) => console.warn(`[luka-ai-hub] ${message}`)
          }
        }
      : {}),
    ...(dropMode && config.hubDropRepo && config.hubDropGithubToken
      ? {
          grokDrop: {
            repo: config.hubDropRepo,
            token: config.hubDropGithubToken,
            replies: dropMode.personas,
            pollMs: config.hubDropPollSeconds * 1000,
            log: (message: string) => console.warn(`[luka-ai-hub] ${message}`)
          }
        }
      : {}),
    ...(dropMode?.research
      ? {
          research: {
            webhookUrl: config.grokGeminiWebhookUrl,
            webhookSecret: config.grokGeminiWebhookSecret ?? config.grokBotWebhookSecret,
            webhookAuthHeader: config.grokGeminiWebhookAuthHeader ?? config.grokBotWebhookAuthHeader,
            collectFirstMs: config.researchCollectFirstMinutes * 60_000,
            collectEveryMs: config.researchCollectEveryMinutes * 60_000,
            timeoutMs: config.researchTimeoutMinutes * 60_000,
            log: (message: string) => console.warn(`[luka-ai-hub] ${message}`)
          }
        }
      : {}),
    ...(config.companySweeps
      ? {
          companySweeps: {
            targets,
            stateDir,
            time: sweepTime,
            push,
            publicUrl: config.publicUrl,
            pushOpen: config.pushOpen,
            log: (message: string) => console.warn(`[luka-ai-hub] ${message}`)
          }
        }
      : {}),
    ...(config.companySweeps && config.companyRuns
      ? {
          companyRuns: {
            agyBin: config.agyBin,
            push,
            publicUrl: config.publicUrl,
            pushOpen: config.pushOpen,
            ciPollMs: config.autoRunCiPollSeconds * 1000,
            log: (message: string) => console.warn(`[luka-ai-hub] ${message}`)
          }
        }
      : {}),
    ...(config.selfUpdate
      ? {
          selfUpdate: {
            repoDir: config.hubDir,
            stateDir,
            port: config.port,
            autoTime: updateTime,
            restart: (code: number) => lifecycle.shutdown?.(code),
            log: (message: string) => console.warn(`[luka-ai-hub] ${message}`)
          }
        }
      : {})
  });
  // The clock's jobs: a request Luka left waiting for a reset (ADR 0057 decision 4), and the
  // next auto run after a queue stopped at a quota wall (decision 8, slice e).
  accounts.startResetChecks(db, agent => runs.listActive().some(run => run.agent === agent), {
    resume_request: resumeAfterReset,
    ...(autoRun ? { restart_auto_run: job => autoRun.restartAfterReset(job) } : {})
  });
  runs.onLifecycle(event => {
    if (event.phase === "start") accounts.noteActivity(runs.get(event.runId)?.agent ?? "");
  });
  lateDb.pendingReviewItems = () => db.countPendingReviewItems();
  if (company) {
    lateDb.projects = () => targets.map((target) => projectDigest(target, { stateDir, store: db.companyFindings, now: new Date() }));
  }

  const socketListener = config.unixSocket ? await listenOnPrivateSocket(app, stateDir) : undefined;
  if (socketListener) console.log(`[luka-ai-hub] local IPC listening on ${socketListener.socketPath}`);

  server.listen(config.port, config.host, () => {
    console.log(
      `[luka-ai-hub] server listening on http://${config.host}:${config.port} (brainDir=${config.brainDir}, projectsRoot=${config.projectsRoot})`
    );
    if (!config.hubToken?.trim()) console.log("[luka-ai-hub] local access token stored in .hub/token");
    if (config.trustTailscaleHeader && !config.tailscaleProxySecret && !verifyTailscaleServe) {
      console.warn("[luka-ai-hub] Tailscale identity authentication requires a trusted proxy secret on this platform");
    }
    if (updater) {
      void updater.start().catch((err: unknown) => console.warn(`[luka-ai-hub] update check failed: ${String(err)}`));
      if (updateTime && updater.supervisor === "launchd") console.log(`[luka-ai-hub] updates itself from ${formatClock(updateTime)} when main moved and nothing runs`);
    }
    if (autoRun) {
      void autoRun.start().catch((err: unknown) => console.warn(`[luka-ai-hub] auto-run recovery failed: ${String(err)}`));
    }
    if (company) {
      // Only the launchd hub itself touches launchd: a hand-started test hub never does.
      const retire =
        detectSupervisor(process.env) === "launchd"
          ? retireSweepLaunchdJobs(company.targets, { log: (message) => console.warn(`[luka-ai-hub] ${message}`) })
          : Promise.resolve([]);
      void retire
        .catch((err: unknown) => console.warn(`[luka-ai-hub] could not remove the old sweep job: ${String(err)}`))
        .finally(() => {
          company.start();
          builder?.start();
        });
      console.log(`[luka-ai-hub] nightly sweeps at ${formatClock(sweepTime)}: ${company.targets.map((t) => t.name).join(", ")}`);
    }
    if (watch) {
      watch.start();
      console.log(
        `[luka-ai-hub] watch loop on: ${config.watchRepos.join(", ")} every ${config.watchIntervalMinutes} min, brief at ${config.morningBriefTime}${config.githubReadToken ? "" : " (no GitHub token: CI/PR skipped)"}`
      );
    }
    if (grokDropPoller?.handlesReplies) {
      grokDropPoller.start();
      console.log(
        `[luka-ai-hub] grok-drop polling ${config.hubDropRepo} every ${config.hubDropPollSeconds} s`
      );
    }
    // After an update of macOS its text models are built again. Better now than at his first picture.
    pictures?.wake();
    if (researchService) {
      researchService.start();
      console.log(
        `[luka-ai-hub] Deep Research by the Gemini Grok Bot on${researchService.problem ? ` (${researchService.problem}: runs stop before sending)` : ""}`
      );
    }
  });

  // Never leave a whisper-server child behind, however the hub exits.
  process.on("exit", () => {
    transcriber?.close();
    captureModel.close();
    codexAdapter?.stopAhead();
  });

  let stopping = false;
  lifecycle.shutdown = (code: number) => {
    if (stopping) return;
    stopping = true;
    connection?.stop();
    for (const check of accounts.resetChecks) check.stop();
    codexAdapter?.stopAhead();
    if (code === RESTART_EXIT_CODE) console.warn("[luka-ai-hub] restarting on the updated build");
    transcriber?.close();
    captureModel.close();
    watch?.stop();
    grokDropPoller?.stop();
    researchService?.stop();
    updater?.stop();
    stopRetroScheduler?.();
    // Running agents are killed and recorded as stopped before the hub exits (ADR 0027).
    void Promise.allSettled([autoRun?.shutdown(8_000), company?.stop(8_000), builder?.stop(8_000), commands.shutdown(), proof.shutdown(), cancelHistoryRecovery()]).finally(() => {
      // Open SSE streams would keep close() waiting; the exit can't wait for them.
      socketListener?.server.close();
      server.close(() => undefined);
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      db.close();
      watchStore?.close();
      process.exit(code);
    });
  };
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => lifecycle.shutdown?.(0));
}

void main();
