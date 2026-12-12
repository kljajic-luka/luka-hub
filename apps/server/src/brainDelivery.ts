import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BRAIN_GENERATED_DIR,
  buildGrokSafePack,
  ensureBrainCompiled,
  hasInstalledBrain,
  installCompiledBrain,
  type BrainInstallTarget,
  type BrainIssue,
  type GrokSafePack
} from "@luka-ai-hub/core";

/**
 * How each engine gets the brain core on a hub turn (ADR 0051 decision 5), so it arrives once
 * and in the engine's own place:
 *
 * - Claude: in the system prompt through `--append-system-prompt-file`, or not at all when the
 *   core is installed in the personal `CLAUDE.md` (Claude then reads it itself).
 * - Codex: in the prompt bundle, or not at all when installed in `$CODEX_HOME/AGENTS.md`.
 * - Grok: the redacted copy in place of the core (ADR 0042 decision 12).
 * - Antigravity and the rest: in the prompt bundle. Antigravity runs with each Google
 *   account's own home folder, so a file in `~/.gemini` would not reach it.
 *
 * Every call compiles first when the brain changed, so an edit reaches the next turn.
 */

export interface BrainDelivery {
  /** Leave the core out of the prompt bundle. */
  omitCore: boolean;
  /** Claude: the file for `--append-system-prompt-file`. */
  systemPromptFile?: string;
  /** Text to put where the core would have been (Grok's redacted copy). */
  replacementCore?: string;
}

export interface BrainDeliveryOptions {
  brainDir: string;
  /** Personal `CLAUDE_CONFIG_DIR`; its `CLAUDE.md` is where an installed core lives. */
  claudeConfigDir?: string;
  /** `CODEX_HOME`, default `~/.codex`. */
  codexHome?: string;
  /** Home folder holding `.agents/skills` (tests); default the user's home. */
  agentsSkillsHome?: string;
  /**
   * Refresh copies Luka installed in the engines' user files after a recompile. Only the live
   * hub turns this on, so a test or a scratch hub never writes into his real home folder.
   */
  refreshInstalled?: boolean;
}

export function claudeUserRulesFile(claudeConfigDir: string | undefined): string | undefined {
  return claudeConfigDir ? path.join(claudeConfigDir, "CLAUDE.md") : undefined;
}

export function codexUserRulesFile(codexHome: string | undefined): string {
  return path.join(codexHome ?? path.join(os.homedir(), ".codex"), "AGENTS.md");
}

export class BrainDeliveryService {
  private lastIssues: BrainIssue[] = [];

  constructor(private readonly opts: BrainDeliveryOptions) {}

  /** Problems from the last compile (a refused or over-cap file), for Needs you. */
  issues(): BrainIssue[] {
    return this.lastIssues;
  }

  async compile(): Promise<{ rewritten: boolean; issues: BrainIssue[] }> {
    try {
      const { compiled, rewritten } = await ensureBrainCompiled(this.opts.brainDir);
      this.lastIssues = compiled.issues;
      // Copies Luka installed (`npm run brain -- install`) follow every change; files without
      // the block are never touched, so installing stays his choice.
      if (rewritten && this.opts.refreshInstalled) {
        const targets: BrainInstallTarget[] = [];
        for (const t of this.installTargets()) {
          if (await hasInstalledBrain(t.rulesFile)) targets.push(t);
        }
        if (targets.length > 0) await installCompiledBrain(compiled, targets);
      }
      return { rewritten, issues: compiled.issues };
    } catch (err) {
      const issue: BrainIssue = {
        id: "brain-compile-failed",
        level: "error",
        title: "The brain could not be compiled",
        line: `${err instanceof Error ? err.message : String(err)}. Hub turns still get core.md through the prompt.`
      };
      this.lastIssues = [issue];
      return { rewritten: false, issues: [issue] };
    }
  }

  /** The same targets `npm run brain -- install` writes. */
  installTargets(): BrainInstallTarget[] {
    const targets: BrainInstallTarget[] = [];
    const claudeRules = claudeUserRulesFile(this.opts.claudeConfigDir);
    if (claudeRules && this.opts.claudeConfigDir) {
      targets.push({ rulesFile: claudeRules, block: "claude/CLAUDE.md", skillsDir: path.join(this.opts.claudeConfigDir, "skills") });
    }
    targets.push({
      rulesFile: codexUserRulesFile(this.opts.codexHome),
      block: "agents/AGENTS.md",
      skillsDir: path.join(this.opts.agentsSkillsHome ?? os.homedir(), ".agents", "skills")
    });
    return targets;
  }

  private generated(rel: string): string {
    return path.join(this.opts.brainDir, BRAIN_GENERATED_DIR, rel);
  }

  private async exists(file: string): Promise<boolean> {
    try {
      return (await fs.stat(file)).isFile();
    } catch {
      return false;
    }
  }

  /**
   * The "Copy Grok-Safe Pack" text: the compiled `grok-safe-core.md` with the Private Chat
   * reminder. Undefined when nothing is compiled yet (never the unredacted core instead).
   */
  async grokSafePack(): Promise<GrokSafePack | undefined> {
    await this.compile();
    try {
      const pack = buildGrokSafePack(await fs.readFile(this.generated("grok-safe-core.md"), "utf8"));
      return pack.text ? pack : undefined;
    } catch {
      return undefined;
    }
  }

  async forAgent(agentId: string | undefined): Promise<BrainDelivery> {
    await this.compile();
    if (agentId === "claude") {
      const userRules = claudeUserRulesFile(this.opts.claudeConfigDir);
      if (userRules && (await hasInstalledBrain(userRules))) return { omitCore: true };
      const file = this.generated("claude/system-append.md");
      if (await this.exists(file)) return { omitCore: true, systemPromptFile: file };
      return { omitCore: false };
    }
    if (agentId === "codex") {
      return { omitCore: await hasInstalledBrain(codexUserRulesFile(this.opts.codexHome)) };
    }
    if (agentId?.startsWith("grok")) {
      try {
        const text = (await fs.readFile(this.generated("grok-safe-core.md"), "utf8")).trim();
        return { omitCore: true, replacementCore: text ? `=== LUKA'S BRAIN (core.md, Grok copy) ===\n${text}` : undefined };
      } catch {
        // No compile yet: send nothing rather than the unredacted core.
        return { omitCore: true };
      }
    }
    return { omitCore: false };
  }
}
