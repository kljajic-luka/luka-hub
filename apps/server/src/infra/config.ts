import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Expands leading `~` or `~/` to the current user's home directory.
 */
export function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

/**
 * Where the local capture model is by default: the Qwen3.5-9B Q4_K_M GGUF in the Hugging Face
 * cache (`hf download unsloth/Qwen3.5-9B-GGUF Qwen3.5-9B-Q4_K_M.gguf`). "" when it isn't there.
 */
export function defaultLocalModelPath(home = os.homedir()): string {
  const snapshots = path.join(home, ".cache", "huggingface", "hub", "models--unsloth--Qwen3.5-9B-GGUF", "snapshots");
  try {
    for (const snap of fs.readdirSync(snapshots).sort().reverse()) {
      const file = path.join(snapshots, snap, "Qwen3.5-9B-Q4_K_M.gguf");
      if (fs.existsSync(file)) return file;
    }
  } catch {
    // No cache folder: capture reports the model as missing.
  }
  return "";
}

export interface ServerConfig {
  port: number;
  host: string;
  hubToken?: string;
  tailscaleAllowedUser?: string;
  trustTailscaleHeader: boolean;
  tailscaleProxySecret?: string;
  unixSocket: boolean;
  allowedHosts: string[];
  hubDir: string;
  brainDir: string;
  projectsRoot: string;
  /**
   * Repos whose Claude hooks and `.mcp.json` servers need no card (ADR 0051 decision 4):
   * the hub's own repo and MaliRitam, plus HUB_TRUSTED_REPOS (comma list).
   */
  trustedRepos: string[];
  /** Exact repo paths allowed outside PROJECTS_ROOT (HUB_WORKSPACE_ROOTS, comma list). */
  workspaceRepos: string[];
  contextMaxChars: number;
  dbPath: string;
  webDistDir: string;
  personalAnthropicApiKey?: string;
  claudeConfigDir?: string;
  claudeBin: string;
  claudeEditPermissionMode: "bypassPermissions" | "acceptEdits";
  /** Luka's policy: every agent turn runs in Edit with full permissions (bypass/turbo). */
  alwaysEdit: boolean;
  agyEditSkipPermissions: boolean;
  agyBin: string;
  /** Codex through `codex app-server` on Luka's ChatGPT sign-in (ADR 0051 A01). Off with HUB_CODEX=off. */
  codexEnabled: boolean;
  codexBin: string;
  /** Start a thread's next Codex child ahead of the turn (ADR 0057, slice b2). Off with HUB_CODEX_AHEAD=off. */
  codexAhead: boolean;
  agyModel: string;
  agyWorkspace: string;
  agyAskMode: string;
  agyEditMode: string;
  /** Grok Bot (webhooks + hub-drop polling). Off unless HUB_GROK_BOT=on. */
  grokBotEnabled: boolean;
  grokBotWebhookUrl?: string;
  grokBotWebhookSecret?: string;
  grokBotWebhookAuthHeader?: string;
  grokPersonaWebhookUrls: Record<string, string>;
  hubDropRepo?: string;
  hubDropGithubToken?: string;
  hubDropPollSeconds: number;
  /**
   * Gemini Deep Research by the Gemini Grok Bot (ADR 0044 decision 13). Off unless
   * HUB_GROK_RESEARCH=on; independent of HUB_GROK_BOT, so the personas stay off.
   */
  grokResearchEnabled: boolean;
  /** GROK_BOT_WEBHOOK_URL_GROK_GEMINI: the Gemini Grok Bot's webhook. */
  grokGeminiWebhookUrl?: string;
  /**
   * GROK_BOT_WEBHOOK_SECRET_GROK_GEMINI / GROK_BOT_WEBHOOK_AUTH_HEADER_GROK_GEMINI: the Gemini
   * bot's own webhook key and auth mode, when its automation has a key of its own. Unset: the
   * shared GROK_BOT_WEBHOOK_SECRET / GROK_BOT_WEBHOOK_AUTH_HEADER.
   */
  grokGeminiWebhookSecret?: string;
  grokGeminiWebhookAuthHeader?: string;
  /** First collect wake after the start (default 15), then every N minutes (default 10). */
  researchCollectFirstMinutes: number;
  researchCollectEveryMinutes: number;
  /** A run with no report this long after its start fails (default 90). */
  researchTimeoutMinutes: number;
  /** ADR 0040: default autonomous turn budget per Luka message (1..20, default 8). */
  autonomousTurnBudget: number;
  xaiApiKey?: string;
  expectedGithubUser: string;
  personalGitName?: string;
  personalGitEmail?: string;
  cloudflareMcpUrl?: string;
  /** Voice input (ADR 0007): whisper.cpp server binary and model. */
  whisperBin: string;
  whisperModel: string;
  /** Silero VAD model; a missing file only turns silence skipping off. */
  whisperVadModel: string;
  whisperLanguage: string;
  whisperPrompt: string;
  whisperIdleMs: number;
  /** Local model for walk capture (ADR 0042 decision 9): Qwen3.5-9B GGUF under llama-server. */
  localModelPath: string;
  llamaServerBin: string;
  localModelIdleMs: number;
  /** File Say-Back records into the brain (HUB_BRAIN_CAPTURE=off turns it off). */
  brainCaptureFiling: boolean;
  /** Minutes a brainstorm stays quiet before its Say-Back starts by itself; 0 = only on a tap. */
  sayBackQuietMinutes: number;
  voiceEnabled: boolean;
  /** ADR 0024: collectors + 07:15 morning brief run only where this is true (the Mac mini). */
  morningBrief: boolean;
  morningBriefTime: string;
  /** `owner/repo` list the collectors watch (HUB_WATCH_REPOS). */
  watchRepos: string[];
  watchIntervalMinutes: number;
  watchDbPath: string;
  /** Repo whose STATE.md (on GitHub, default branch) the drift check reads (HUB_WATCH_STATE_REPO). */
  watchStateRepo: string;
  statusLineFile: string;
  /** Read-only GitHub token for the collectors; never passed to agents. */
  githubReadToken?: string;
  ntfyUrl?: string;
  ntfyTopic?: string;
  ntfyToken?: string;
  /** The hub's Tailscale URL (https://<mac-mini>.<tailnet>.ts.net), for push links. */
  publicUrl?: string;
  /** HUB_PUSH_OPEN=app: push Open links use the LukaHub app's `lukahub://` scheme. */
  pushOpen: "app" | "web";
  /** Nightly project sweeps (ADR 0046): HUB_COMPANY_SWEEPS=on|off, else on where the morning brief runs. */
  companySweeps: boolean;
  /** HUB_SWEEP_TIME (HH:MM), default 02:30. */
  sweepTime: string;
  /** Runs on a Go (ADR 0045): HUB_COMPANY_RUNS=on|off, else with the sweeps. */
  companyRuns: boolean;
  /** The auto-run supervisor (ADR 0027): on unless HUB_AUTO_RUNS=off. */
  autoRuns: boolean;
  /** Quiet-hour update (ADR 0046): HUB_AUTO_UPDATE=on|off, else on where the brief runs. */
  autoUpdate: boolean;
  updateTime: string;
  /** One-tap update from main (ADR 0028): on unless HUB_SELF_UPDATE=off. */
  selfUpdate: boolean;
  /** How often a run polls its PR's `verify` check (default 30 s). */
  autoRunCiPollSeconds: number;
  /** AUTO_RUN_FORCE_DRY_RUN=on: every start is a dry run. For a scratch hub that rehearses the supervisor. */
  autoRunForceDryRun: boolean;
  /** Test-only gate for the file attachments workflow (`HUB_ATTACHMENTS_TEST_ONLY=on`, default false). */
  attachmentsEnabled: boolean;
  /** Files in the reply (ADR 0082): `HUB_FILES_IN_REPLY=on`. Slice 09 removes the switch. */
  filesInReply: boolean;
  /** Takes from Sotto on the iPhone (ADR 0086): `HUB_SOTTO_RELAY=on`, default false. */
  sottoRelay: boolean;
}

function minutes(raw: string | undefined, fallback: number): number {
  const v = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(v) && v >= 1 ? Math.min(v, 24 * 60) : fallback;
}

/**
 * What the `hub-drop` client serves: persona replies (`HUB_GROK_BOT`), research runs
 * (`HUB_GROK_RESEARCH`), or both. Null when neither is on or the repo isn't set.
 */
export function grokDropMode(config: Pick<ServerConfig, "grokBotEnabled" | "grokResearchEnabled" | "hubDropRepo" | "hubDropGithubToken">): {
  personas: boolean;
  research: boolean;
} | null {
  if (!config.hubDropRepo || !config.hubDropGithubToken) return null;
  if (!config.grokBotEnabled && !config.grokResearchEnabled) return null;
  return { personas: config.grokBotEnabled, research: config.grokResearchEnabled };
}

/**
 * Minimal .env loader (no external dependency); preserves already-set env vars.
 */
export function loadDotEnv(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

export function loadConfig(cwd = process.cwd()): ServerConfig {
  loadDotEnv(path.join(cwd, ".env"));
  const hubDir = path.resolve(expandHome(process.env.HUB_DIR || cwd));
  const brainDir = path.resolve(
    expandHome(process.env.BRAIN_DIR || path.join(os.homedir(), "luka-brain"))
  );
  const projectsRoot = path.resolve(
    expandHome(process.env.PROJECTS_ROOT || path.join(os.homedir(), "projects"))
  );
  const dbPathRaw = process.env.HUB_DB_PATH
    ? expandHome(process.env.HUB_DB_PATH)
    : path.join(hubDir, ".hub", "hub.sqlite");
  const dbPath = dbPathRaw === ":memory:" ? ":memory:" : path.resolve(hubDir, dbPathRaw);

  const port = Number.parseInt(process.env.PORT || "3001", 10) || 3001;
  const host = process.env.HOST || "127.0.0.1";
  const parsedMaxChars = Number.parseInt(process.env.CONTEXT_MAX_CHARS || "16000", 10);
  const contextMaxChars =
    Number.isFinite(parsedMaxChars) && parsedMaxChars > 0 ? parsedMaxChars : 16000;
  const webDistDir = path.resolve(
    expandHome(process.env.WEB_DIST_DIR || path.join(import.meta.dirname, "../../../web/dist"))
  );

  const grokPersonaWebhookUrls: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    const match = key.match(/^GROK_BOT_WEBHOOK_URL_([A-Z0-9_]+)$/);
    if (match && value?.trim()) {
      const slug = match[1].toLowerCase().replace(/_/g, "-");
      grokPersonaWebhookUrls[slug] = value.trim();
      if (!slug.startsWith("grok-")) {
        grokPersonaWebhookUrls[`grok-${slug}`] = value.trim();
      }
    }
  }

  const tailscaleAllowedUser = process.env.TAILSCALE_ALLOWED_USER?.trim() || undefined;
  const tailscaleTrust = process.env.TRUST_TAILSCALE_HEADER?.trim().toLowerCase();
  const tailscaleProxySecret = process.env.TAILSCALE_PROXY_SECRET?.trim() || undefined;

  return {
    port,
    host,
    hubToken: process.env.HUB_TOKEN || undefined,
    tailscaleAllowedUser,
    // Existing phone setup explicitly configures the login. On Mac that opts into
    // verified native Serve, preserving the current phone setup and HTTPS URL.
    trustTailscaleHeader: tailscaleTrust === "true" ||
      (tailscaleTrust === undefined && process.platform === "darwin" && !!tailscaleAllowedUser && !tailscaleProxySecret),
    tailscaleProxySecret,
    unixSocket: process.env.HUB_UNIX_SOCKET === "on",
    allowedHosts: (process.env.HUB_ALLOWED_HOSTS || "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
    hubDir,
    brainDir,
    projectsRoot,
    trustedRepos: [
      hubDir,
      path.join(os.homedir(), "projects", "MaliRitam"),
      ...(process.env.HUB_TRUSTED_REPOS || "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => path.resolve(expandHome(p)))
    ],
    workspaceRepos: (process.env.HUB_WORKSPACE_ROOTS || "")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => path.resolve(expandHome(p))),
    contextMaxChars,
    dbPath,
    webDistDir,
    personalAnthropicApiKey: process.env.PERSONAL_ANTHROPIC_API_KEY || undefined,
    claudeConfigDir: process.env.CLAUDE_CONFIG_DIR
      ? path.resolve(expandHome(process.env.CLAUDE_CONFIG_DIR))
      : undefined,
    claudeBin: process.env.CLAUDE_BIN || "claude",
    claudeEditPermissionMode:
      process.env.CLAUDE_EDIT_PERMISSION_MODE === "acceptEdits"
        ? "acceptEdits"
        : "bypassPermissions",
    alwaysEdit: process.env.HUB_ALWAYS_EDIT !== "false",
    agyEditSkipPermissions: process.env.AGY_EDIT_SKIP_PERMISSIONS !== "false",
    agyBin: process.env.AGY_BIN || "agy",
    codexEnabled: process.env.HUB_CODEX?.trim().toLowerCase() !== "off",
    codexBin: process.env.CODEX_BIN || "codex",
    codexAhead: process.env.HUB_CODEX_AHEAD?.trim().toLowerCase() !== "off",
    agyModel: process.env.AGY_MODEL ?? "",
    agyWorkspace: path.resolve(expandHome(process.env.AGY_WORKSPACE || hubDir)),
    agyAskMode: process.env.AGY_ASK_MODE || "plan",
    agyEditMode: process.env.AGY_EDIT_MODE || "accept-edits",
    grokBotEnabled: process.env.HUB_GROK_BOT?.trim().toLowerCase() === "on",
    grokBotWebhookUrl:
      process.env.GROK_BOT_WEBHOOK_URL || process.env.GROK_WEBHOOK_URL || undefined,
    grokBotWebhookSecret: process.env.GROK_BOT_WEBHOOK_SECRET || undefined,
    grokBotWebhookAuthHeader: process.env.GROK_BOT_WEBHOOK_AUTH_HEADER?.trim() || undefined,
    grokPersonaWebhookUrls,
    hubDropRepo: process.env.HUB_DROP_REPO?.trim() || undefined,
    hubDropGithubToken: process.env.HUB_DROP_GITHUB_TOKEN?.trim() || undefined,
    grokResearchEnabled: process.env.HUB_GROK_RESEARCH?.trim().toLowerCase() === "on",
    grokGeminiWebhookUrl: process.env.GROK_BOT_WEBHOOK_URL_GROK_GEMINI?.trim() || undefined,
    grokGeminiWebhookSecret: process.env.GROK_BOT_WEBHOOK_SECRET_GROK_GEMINI?.trim() || undefined,
    grokGeminiWebhookAuthHeader: process.env.GROK_BOT_WEBHOOK_AUTH_HEADER_GROK_GEMINI?.trim() || undefined,
    researchCollectFirstMinutes: minutes(process.env.HUB_RESEARCH_COLLECT_FIRST_MINUTES, 15),
    researchCollectEveryMinutes: minutes(process.env.HUB_RESEARCH_COLLECT_EVERY_MINUTES, 10),
    researchTimeoutMinutes: minutes(process.env.HUB_RESEARCH_TIMEOUT_MINUTES, 90),
    hubDropPollSeconds: (() => {
      const v = Number.parseInt(process.env.HUB_DROP_POLL_SECONDS || "10", 10);
      return Number.isFinite(v) && v >= 1 ? Math.min(v, 300) : 10;
    })(),
    autonomousTurnBudget: (() => {
      const v = Number.parseInt(process.env.HUB_AUTONOMOUS_TURN_BUDGET || "8", 10);
      return Number.isFinite(v) && v >= 1 ? Math.min(v, 20) : 8;
    })(),
    xaiApiKey: process.env.XAI_API_KEY || undefined,
    expectedGithubUser: process.env.EXPECTED_GITHUB_USER || "kljajic-luka",
    personalGitName: process.env.PERSONAL_GIT_NAME || undefined,
    personalGitEmail: process.env.PERSONAL_GIT_EMAIL || undefined,
    cloudflareMcpUrl: process.env.CLOUDFLARE_MCP_URL || undefined,
    whisperBin: expandHome(process.env.WHISPER_SERVER_BIN || "whisper-server"),
    whisperModel: path.resolve(
      expandHome(
        process.env.WHISPER_MODEL ||
          path.join(os.homedir(), ".local", "share", "whisper", "ggml-medium.en.bin")
      )
    ),
    whisperVadModel: path.resolve(
      expandHome(
        process.env.WHISPER_VAD_MODEL ||
          path.join(os.homedir(), ".local", "share", "whisper", "ggml-silero-v6.2.0.bin")
      )
    ),
    whisperLanguage: process.env.WHISPER_LANGUAGE || "en",
    whisperPrompt:
      process.env.WHISPER_PROMPT ??
      // Written as sentences on purpose: whisper copies the hint's style, and a bare list of
      // names made it drop punctuation from whole notes.
      "Hey, it's Luka. I'm building my AI hub with Claude Code, Sonnet, Opus, Codex, Antigravity, agy, Grok Bot, Gemini, and Deep Research. First, check the worktree, the diff, the PR, and the ADR. Then, run npm and TypeScript, and open Mali Ritam in TestFlight and the PWA over Tailscale.",
    whisperIdleMs: (() => {
      const v = Number.parseInt(process.env.WHISPER_IDLE_MINUTES || "15", 10);
      return Number.isFinite(v) && v >= 0 ? v * 60_000 : 15 * 60_000;
    })(),
    localModelPath: process.env.LOCAL_MODEL_PATH
      ? path.resolve(expandHome(process.env.LOCAL_MODEL_PATH))
      : defaultLocalModelPath(),
    llamaServerBin: expandHome(process.env.LLAMA_SERVER_BIN || "llama-server"),
    localModelIdleMs: (() => {
      const v = Number.parseInt(process.env.LOCAL_MODEL_IDLE_MINUTES || "2", 10);
      return Number.isFinite(v) && v >= 0 ? v * 60_000 : 2 * 60_000;
    })(),
    brainCaptureFiling: process.env.HUB_BRAIN_CAPTURE !== "off",
    sayBackQuietMinutes: (() => {
      const v = Number.parseInt(process.env.HUB_SAY_BACK_QUIET_MINUTES || "10", 10);
      return Number.isFinite(v) && v >= 0 ? v : 10;
    })(),
    voiceEnabled: process.env.HUB_VOICE !== "false",
    morningBrief: process.env.HUB_MORNING_BRIEF === "true",
    morningBriefTime: process.env.HUB_MORNING_BRIEF_TIME || "07:15",
    watchRepos: (process.env.HUB_WATCH_REPOS || "kljajic-luka/luka-hub")
      .split(",")
      .map((r) => r.trim())
      .filter((r) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r)),
    watchIntervalMinutes: (() => {
      const v = Number.parseInt(process.env.HUB_WATCH_INTERVAL_MINUTES || "5", 10);
      return Number.isFinite(v) && v >= 1 ? v : 5;
    })(),
    watchDbPath: path.resolve(hubDir, expandHome(process.env.HUB_WATCH_DB_PATH || path.join(".hub", "watch.sqlite"))),
    watchStateRepo: (process.env.HUB_WATCH_STATE_REPO || "").trim(),
    statusLineFile: path.resolve(
      hubDir,
      expandHome(process.env.HUB_STATUSLINE_FILE || path.join(".hub", "claude-statusline.json"))
    ),
    githubReadToken: process.env.HUB_GITHUB_READ_TOKEN || undefined,
    ntfyUrl: process.env.HUB_PUSH_NTFY_URL || undefined,
    ntfyTopic: process.env.HUB_PUSH_NTFY_TOPIC || undefined,
    ntfyToken: process.env.HUB_PUSH_NTFY_TOKEN || undefined,
    publicUrl: process.env.HUB_PUBLIC_URL || undefined,
    pushOpen: process.env.HUB_PUSH_OPEN?.trim().toLowerCase() === "app" ? "app" : "web",
    companySweeps: (() => {
      const v = process.env.HUB_COMPANY_SWEEPS?.trim().toLowerCase();
      return v === "on" || (v !== "off" && process.env.HUB_MORNING_BRIEF === "true");
    })(),
    sweepTime: process.env.HUB_SWEEP_TIME || "02:30",
    companyRuns: process.env.HUB_COMPANY_RUNS?.trim().toLowerCase() !== "off",
    autoRuns: process.env.HUB_AUTO_RUNS !== "off",
    selfUpdate: process.env.HUB_SELF_UPDATE !== "off",
    autoUpdate: (() => {
      const v = process.env.HUB_AUTO_UPDATE?.trim().toLowerCase();
      return v === "on" || (v !== "off" && process.env.HUB_MORNING_BRIEF === "true");
    })(),
    updateTime: process.env.HUB_UPDATE_TIME || "01:30",
    autoRunCiPollSeconds: (() => {
      const v = Number.parseInt(process.env.AUTO_RUN_CI_POLL_SECONDS || "30", 10);
      return Number.isFinite(v) && v >= 1 ? Math.min(v, 300) : 30;
    })(),
    autoRunForceDryRun: process.env.AUTO_RUN_FORCE_DRY_RUN?.trim().toLowerCase() === "on",
    attachmentsEnabled: process.env.HUB_ATTACHMENTS_TEST_ONLY?.trim().toLowerCase() === "on",
    filesInReply: process.env.HUB_FILES_IN_REPLY?.trim().toLowerCase() === "on",
    sottoRelay: process.env.HUB_SOTTO_RELAY?.trim().toLowerCase() === "on"
  };
}
