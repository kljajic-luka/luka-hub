import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  ATTACHMENT_ENGINE_IDS,
  buildCodexChildEnv,
  CODEX_DEFAULT_MODEL,
  CodexAppServer,
  defaultSpawn,
  type AttachmentEngineId,
  type SpawnLike
} from "@luka-ai-hub/core";

const execFileAsync = promisify(execFile);

const CLI_VERSION_CACHE_MS = 60_000;
const SEMVER_RE = /\b(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\b/;

export interface AttachmentEngineIdentity {
  cliVersion?: string;
  model?: string;
  /** Explicit per-model input modalities reported by the engine (e.g., Codex `model/list`). */
  modelModalities?: Record<string, string[]>;
  /** Direct override for tests or engines that report image-input support for the active model. */
  supportsImageInput?: boolean;
}

interface CachedVersion {
  version: string | undefined;
  checkedAt: number;
}

interface CachedCodexIdentity {
  cliVersion: string | undefined;
  defaultModel: string | undefined;
  modelModalities: Record<string, string[]> | undefined;
  checkedAt: number;
}

const versionCache = new Map<string, CachedVersion>();
const agyVersionCache = new Map<string, CachedVersion>();
const codexIdentityCache = new Map<string, CachedCodexIdentity>();

/**
 * Reads `claude --version` cleanly without spawning a model turn.
 * Caches per binary + config dir for 60 seconds so preview polling stays fast.
 */
export async function readClaudeCliVersion(
  bin: string,
  env?: NodeJS.ProcessEnv
): Promise<string | undefined> {
  const key = `${bin}\0${env?.CLAUDE_CONFIG_DIR ?? ""}`;
  const now = Date.now();
  const cached = versionCache.get(key);
  if (cached && now - cached.checkedAt < CLI_VERSION_CACHE_MS) {
    return cached.version;
  }
  try {
    const { stdout } = await execFileAsync(bin, ["--version"], {
      timeout: 3_000,
      env: env ?? process.env,
      maxBuffer: 64 * 1024
    });
    const match = SEMVER_RE.exec(stdout);
    const version = match?.[1];
    versionCache.set(key, { version, checkedAt: now });
    return version;
  } catch {
    versionCache.set(key, { version: undefined, checkedAt: now });
    return undefined;
  }
}

/**
 * Reads `agy --version` cleanly without spawning a model turn.
 * Caches per binary for 60 seconds so preview polling stays fast.
 */
export async function readAgyCliVersion(
  bin: string,
  opts?: {
    env?: NodeJS.ProcessEnv;
    bypassCache?: boolean;
    now?: () => number;
    execVersion?: (bin: string, env: NodeJS.ProcessEnv) => Promise<string>;
  }
): Promise<string | undefined> {
  const key = bin;
  const now = (opts?.now ?? Date.now)();
  if (!opts?.bypassCache) {
    const cached = agyVersionCache.get(key);
    if (cached && now - cached.checkedAt < CLI_VERSION_CACHE_MS) {
      return cached.version;
    }
  }
  try {
    const stdout = opts?.execVersion
      ? await opts.execVersion(bin, opts.env ?? process.env)
      : (
          await execFileAsync(bin, ["--version"], {
            timeout: 3_000,
            env: opts?.env ?? process.env,
            maxBuffer: 64 * 1024
          })
        ).stdout;
    const match = SEMVER_RE.exec(stdout);
    const version = match?.[1];
    agyVersionCache.set(key, { version, checkedAt: now });
    return version;
  } catch {
    agyVersionCache.set(key, { version: undefined, checkedAt: now });
    return undefined;
  }
}

/**
 * Reads Codex's CLI version (`server.cliVersion`) and `model/list` (`inputModalities` + default
 * model) via one short-lived `codex app-server` handshake without running any model turn.
 * Cached per binary for 60 seconds.
 */
export async function readCodexCliIdentity(
  bin: string,
  opts?: { env?: NodeJS.ProcessEnv; spawnFn?: SpawnLike; bypassCache?: boolean }
): Promise<{
  cliVersion?: string;
  defaultModel?: string;
  modelModalities?: Record<string, string[]>;
}> {
  const key = `${bin}\0${opts?.env?.CODEX_HOME ?? ""}`;
  const now = Date.now();
  if (!opts?.bypassCache && !opts?.spawnFn) {
    const cached = codexIdentityCache.get(key);
    if (cached && now - cached.checkedAt < CLI_VERSION_CACHE_MS) {
      return {
        ...(cached.cliVersion ? { cliVersion: cached.cliVersion } : {}),
        ...(cached.defaultModel ? { defaultModel: cached.defaultModel } : {}),
        ...(cached.modelModalities ? { modelModalities: cached.modelModalities } : {})
      };
    }
  }
  const server = new CodexAppServer({
    bin,
    env: buildCodexChildEnv(opts?.env ?? process.env),
    spawnFn: opts?.spawnFn ?? defaultSpawn,
    requestTimeoutMs: 5_000
  });
  try {
    await server.start();
    const cliVersion = server.cliVersion?.trim() || undefined;
    let defaultModel: string | undefined;
    let modelModalities: Record<string, string[]> | undefined;
    try {
      const list = (await server.request("model/list", {})) as {
        data?: Array<{ id?: string; model?: string; isDefault?: boolean; inputModalities?: unknown }>;
      };
      if (Array.isArray(list?.data)) {
        const map: Record<string, string[]> = {};
        for (const entry of list.data) {
          const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : undefined;
          const alias = typeof entry.model === "string" && entry.model.trim() ? entry.model.trim() : undefined;
          if (entry.isDefault === true && (id || alias)) {
            defaultModel = id ?? alias;
          }
          if (Array.isArray(entry.inputModalities)) {
            const mods = entry.inputModalities.filter((x): x is string => typeof x === "string");
            if (id) map[id] = mods;
            if (alias && alias !== id) map[alias] = mods;
          }
        }
        if (Object.keys(map).length > 0) modelModalities = map;
      }
    } catch {
      // Minimal app-server or older version without model/list.
    }
    if (!opts?.spawnFn) {
      codexIdentityCache.set(key, { cliVersion, defaultModel, modelModalities, checkedAt: now });
    }
    return {
      ...(cliVersion ? { cliVersion } : {}),
      ...(defaultModel ? { defaultModel } : {}),
      ...(modelModalities ? { modelModalities } : {})
    };
  } catch {
    if (!opts?.spawnFn) {
      codexIdentityCache.set(key, {
        cliVersion: undefined,
        defaultModel: undefined,
        modelModalities: undefined,
        checkedAt: now
      });
    }
    return {};
  } finally {
    server.close();
  }
}

export function createAttachmentIdentityResolver(opts: {
  claudeBin: string;
  claudeEnv?: () => NodeJS.ProcessEnv;
  codexBin?: string;
  codexEnv?: () => NodeJS.ProcessEnv;
  codexSpawnFn?: SpawnLike;
  agyBin?: string;
  agyEnv?: () => NodeJS.ProcessEnv;
  agyExecVersion?: (bin: string, env: NodeJS.ProcessEnv) => Promise<string>;
  getSelection?: (agent: AttachmentEngineId) => { model?: string } | undefined;
}): () => Promise<Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>> {
  return async () => {
    const [claudeVersion, codexIdentity, agyVersion] = await Promise.all([
      readClaudeCliVersion(opts.claudeBin, opts.claudeEnv?.()),
      opts.codexBin
        ? readCodexCliIdentity(opts.codexBin, { env: opts.codexEnv?.(), spawnFn: opts.codexSpawnFn })
        : Promise.resolve<{ cliVersion?: string; defaultModel?: string; modelModalities?: Record<string, string[]> }>({}),
      opts.agyBin
        ? readAgyCliVersion(opts.agyBin, {
            env: opts.agyEnv?.(),
            ...(opts.agyExecVersion ? { execVersion: opts.agyExecVersion, bypassCache: true } : {})
          })
        : Promise.resolve<string | undefined>(undefined)
    ]);
    const out: Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>> = {};
    for (const agent of ATTACHMENT_ENGINE_IDS) {
      const selectedModel = opts.getSelection?.(agent)?.model?.trim() || undefined;
      if (agent === "claude") {
        if (claudeVersion || selectedModel) {
          out.claude = { ...(claudeVersion ? { cliVersion: claudeVersion } : {}), ...(selectedModel ? { model: selectedModel } : {}) };
        }
      } else if (agent === "codex") {
        const model = selectedModel || codexIdentity.defaultModel || (opts.codexBin ? CODEX_DEFAULT_MODEL : undefined);
        const cliVersion = codexIdentity.cliVersion;
        const modelModalities = codexIdentity.modelModalities;
        if (cliVersion || model || modelModalities) {
          out.codex = {
            ...(cliVersion ? { cliVersion } : {}),
            ...(model ? { model } : {}),
            ...(modelModalities ? { modelModalities } : {})
          };
        }
      } else if (agent === "antigravity") {
        if (agyVersion || selectedModel) {
          out.antigravity = {
            ...(agyVersion ? { cliVersion: agyVersion } : {}),
            ...(selectedModel ? { model: selectedModel } : {})
          };
        }
      }
    }
    return out;
  };
}
