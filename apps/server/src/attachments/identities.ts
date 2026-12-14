import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ATTACHMENT_ENGINE_IDS, type AttachmentEngineId } from "@luka-ai-hub/core";

const execFileAsync = promisify(execFile);

const CLI_VERSION_CACHE_MS = 60_000;
const SEMVER_RE = /\b(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\b/;

interface CachedVersion {
  version: string | undefined;
  checkedAt: number;
}

const versionCache = new Map<string, CachedVersion>();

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

export function createAttachmentIdentityResolver(opts: {
  claudeBin: string;
  claudeEnv?: () => NodeJS.ProcessEnv;
  getSelection?: (agent: AttachmentEngineId) => { model?: string } | undefined;
}): () => Promise<Partial<Record<AttachmentEngineId, { cliVersion?: string; model?: string }>>> {
  return async () => {
    const claudeVersion = await readClaudeCliVersion(opts.claudeBin, opts.claudeEnv?.());
    const out: Partial<Record<AttachmentEngineId, { cliVersion?: string; model?: string }>> = {};
    for (const agent of ATTACHMENT_ENGINE_IDS) {
      const model = opts.getSelection?.(agent)?.model?.trim() || undefined;
      const cliVersion = agent === "claude" ? claudeVersion : undefined;
      if (model || cliVersion) {
        out[agent] = { ...(cliVersion ? { cliVersion } : {}), ...(model ? { model } : {}) };
      }
    }
    return out;
  };
}
