import fs from "node:fs/promises";
import path from "node:path";
import type {
  AddDecisionResult,
  AdrEntry,
  AdrInput,
  AdrResult,
  ContextBundleResult,
  ContextBundleSource,
  CreateDecisionInput,
  CreateLessonInput,
  DecisionRecord,
  DecisionStatus,
  IdeaEntry,
  IdeaInput,
  LessonRecord,
  PersonaEntry,
  RepoStoreLayout,
  SeedGlobalBrainResult,
  SessionSummary,
  TurnRecord,
  WorkspaceContextSummary
} from "../types.js";
import type { ContextStore } from "./contextStore.js";
import { compactStateForBundle, RepoHubStore, truncateText } from "./repoHubStore.js";
import { listCloudSafeTopics, loadBrainCore, type BrainIssue } from "../brain/brainCore.js";
import { renderCloudCore } from "../brain/compile.js";
import { formatKilledIdeas, readRepoKilledIdeas } from "../brain/killedIdeas.js";
import { sanitizeMemoryText } from "../brain/sanitize.js";

export interface StarterPersonaTemplate {
  id: string;
  filename: string;
  content: string;
}

export const STARTER_PERSONAS: readonly StarterPersonaTemplate[] = [
  {
    id: "grok-pm",
    filename: "grok-pm.md",
    content: [
      "# @grok-pm — Product Manager",
      "",
      "- Handle: @grok-pm",
      "- Voice: Plain and decisive. Says what to ship first and what to leave out.",
      "- Tools: read",
      "- Role: Product Manager",
      "",
      "## Focus",
      "- Scope features into crisp, shippable milestones (\"every project is one company\").",
      "- Write concise user stories, acceptance criteria, and prioritization trade-offs.",
      "- Keep v1 lean ($0 extra API spend, personal-only workflows, fast mobile UX).",
      ""
    ].join("\n")
  },
  {
    id: "grok-critic",
    filename: "grok-critic.md",
    content: [
      "# @grok-critic — Strategist & Critic",
      "",
      "- Handle: @grok-critic",
      "- Voice: Direct and specific. Names the weakest point first, then a simpler way.",
      "- Tools: read",
      "- Role: Strategist & Critic",
      "",
      "## Focus",
      "- Challenge assumptions, spot blind spots, and surface architectural risks early.",
      "- Propose simpler, more durable alternatives before heavy implementation begins.",
      "- Guard against scope creep, vendor lock-in, and ToS or security pitfalls.",
      ""
    ].join("\n")
  },
  {
    id: "grok-ops",
    filename: "grok-ops.md",
    content: [
      "# @grok-ops — Ops & Infra",
      "",
      "- Handle: @grok-ops",
      "- Voice: Calm and practical. Concrete checks, commands and failure modes.",
      "- Tools: read",
      "- Role: Ops & Infra",
      "",
      "## Focus",
      "- Keep always-on WSL2 and Mac Mini (`launchd`) hosting reliable and portable.",
      "- Maintain Tailscale Serve HTTPS, local SQLite backups, and `.env` hygiene.",
      "- Enforce personal-only account boundaries (`kljajic-luka`) and zero unconfirmed deploys/pushes.",
      ""
    ].join("\n")
  }
];

const STARTER_GLOBAL_AGENTS = [
  "# Global Personal Rules (`AGENTS.md`)",
  "",
  "This directory (`BRAIN_DIR`, `~/luka-brain`) is Luka's personal Global Brain. It holds only lessons and preferences that apply to every repo. When repo `AGENTS.md` contradicts Global Brain defaults, follow repo `AGENTS.md`. Project and hub decisions, state and lessons live in each repo (`docs/adr`, its state file, `docs/LESSONS.md`).",
  "",
  "## Boundaries",
  "- Personal accounts only: GitHub `kljajic-luka`, Luka's personal Claude login (`CLAUDE_CONFIG_DIR=~/.claude-personal`), and Luka's own two Google AI Pro accounts (A1, A3) for `agy`, each signed in once in its own hub folder.",
  "- Google accounts: the hub suggests a switch when one runs low and Luka confirms it with one click. No silent pooling or automatic rotation. Luka accepts the Google ToS risk.",
  "- Never use HireAI/company logins, NebCore, NebGuard, or work credentials.",
  "- `$0` extra API spend; no paid `GEMINI_API_KEY`.",
  "- Git: work on a `<type>/<slug>` branch and commit only after Luka confirms. Luka pushes; an agent pushes a branch or opens a PR only when he asks. Never push or force-push `main`; Luka merges.",
  "- Never create remotes, deploy, or spend money without explicit confirmation.",
  "",
  "## Knowledge Layout",
  "- `PROFILE.md`: Working style and agent split.",
  "- `lessons/`: Cross-project lessons (mistake → rule).",
  "- `decisions/`: Cross-project decisions only.",
  "- `ideas/`: Cross-project ideas (`YYYY-MM-DD-slug.md`).",
  "- `adr/`: Cross-project Architecture Decision Records (`NNNN-slug.md`).",
  "- `personas/`: Reusable company-role personas (`@grok-pm`, `@grok-critic`, `@grok-ops`).",
  ""
].join("\n");

const STARTER_GLOBAL_PROFILE = [
  "# Luka's Personal Working Profile",
  "",
  "- Philosophy: \"Every project is one company\" — ~50% brainstorming/planning/ideas, ~50% multi-repo coding.",
  "- Devices: Laptop/Desktop, iPad, and iPhone over Tailscale HTTPS.",
  "- Agent Role Split:",
  "  - **Claude Code (`claude`)**: High-leverage UI/UX design, architecture, and brainstorming.",
  "  - **Antigravity (`agy`)**: Primary heavy coding and repo-wide implementation engine (Luka's own two Google AI Pro accounts, A1 and A3; Luka confirms every switch).",
  "  - **Grok Personas (`@grok-pm`, `@grok-critic`, `@grok-ops`)**: Async product, critique, and ops brainstorming.",
  ""
].join("\n");

async function writeFileIfMissing(filePath: string, content: string): Promise<boolean> {
  try {
    await fs.writeFile(filePath, content, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw err;
  }
}

/**
 * Safely initializes the Global Brain directory structure and starter files
 * without ever overwriting existing user files.
 */
export async function seedGlobalBrain(brainDir: string): Promise<SeedGlobalBrainResult> {
  const resolvedDir = path.resolve(brainDir);
  await Promise.all([
    fs.mkdir(resolvedDir, { recursive: true }),
    fs.mkdir(path.join(resolvedDir, "ideas"), { recursive: true }),
    fs.mkdir(path.join(resolvedDir, "adr"), { recursive: true }),
    fs.mkdir(path.join(resolvedDir, "decisions"), { recursive: true }),
    fs.mkdir(path.join(resolvedDir, "lessons"), { recursive: true }),
    fs.mkdir(path.join(resolvedDir, "personas"), { recursive: true })
  ]);

  const candidates: Array<{ relPath: string; content: string }> = [
    { relPath: "AGENTS.md", content: STARTER_GLOBAL_AGENTS },
    { relPath: "PROFILE.md", content: STARTER_GLOBAL_PROFILE },
    ...STARTER_PERSONAS.map((persona) => ({
      relPath: `personas/${persona.filename}`,
      content: persona.content
    }))
  ];

  const created: string[] = [];
  const skipped: string[] = [];

  for (const item of candidates) {
    const absPath = path.join(resolvedDir, item.relPath);
    const didCreate = await writeFileIfMissing(absPath, item.content);
    if (didCreate) {
      created.push(item.relPath);
    } else {
      skipped.push(item.relPath);
    }
  }

  return {
    brainDir: resolvedDir,
    created,
    skipped
  };
}

interface BundleSectionSpec {
  layer: "global" | "project";
  kind: ContextBundleSource["kind"];
  label: string;
  path: string;
  text: string;
}

function packLayerSections(
  sections: BundleSectionSpec[],
  cap: number
): { text: string; sources: ContextBundleSource[]; truncated: boolean } {
  if (sections.length === 0 || cap <= 0) {
    return { text: "", sources: [], truncated: sections.length > 0 };
  }

  const parts: string[] = [];
  const sources: ContextBundleSource[] = [];
  let used = 0;
  let truncated = false;

  for (const section of sections) {
    const sepLen = parts.length > 0 ? 2 : 0;
    const remaining = cap - used - sepLen;
    if (remaining <= 0) {
      truncated = true;
      break;
    }

    if (section.text.length <= remaining) {
      parts.push(section.text);
      sources.push({
        layer: section.layer,
        kind: section.kind,
        label: section.label,
        path: section.path,
        chars: section.text.length,
        truncated: false
      });
      used += sepLen + section.text.length;
    } else if (remaining >= 48) {
      const clipped = truncateText(section.text, remaining);
      parts.push(clipped.text);
      sources.push({
        layer: section.layer,
        kind: section.kind,
        label: section.label,
        path: section.path,
        chars: clipped.text.length,
        truncated: true
      });
      used += sepLen + clipped.text.length;
      truncated = true;
      break;
    } else {
      truncated = true;
      break;
    }
  }

  return {
    text: parts.join("\n\n"),
    sources,
    truncated
  };
}

export interface LayeredContextStoreOptions {
  brainDir: string;
  projectDir?: string;
  /**
   * Where the project layer keeps its state, handoff, decision, and lesson records.
   * Defaults to the hub conventions; the workspace map (ADR 0014) can point them elsewhere.
   */
  projectLayout?: Pick<
    RepoStoreLayout,
    "decisionsDir" | "lessonsDir" | "statePath" | "handoffPath" | "decisionsFilePath" | "lessonsFilePath"
  >;
  defaultMaxChars?: number;
  autoSeed?: boolean;
}

/**
 * Two-layer ContextStore combining Layer 1 (Global Brain in `BRAIN_DIR`) and
 * optional Layer 2 (Per-Project Repo under `PROJECTS_ROOT`).
 */
export class LayeredContextStore implements ContextStore {
  readonly brainDir: string;
  readonly projectDir?: string;
  readonly defaultMaxChars: number;
  readonly autoSeed: boolean;
  readonly globalStore: RepoHubStore;
  readonly projectStore?: RepoHubStore;

  private seedPromise: Promise<SeedGlobalBrainResult> | null = null;

  constructor(options: LayeredContextStoreOptions) {
    this.brainDir = path.resolve(options.brainDir);
    this.projectDir = options.projectDir ? path.resolve(options.projectDir) : undefined;
    this.defaultMaxChars = options.defaultMaxChars ?? 16000;
    this.autoSeed = options.autoSeed ?? true;
    this.globalStore = new RepoHubStore(this.brainDir, {
      ideasDir: "ideas",
      adrDir: "adr",
      decisionsDir: "decisions",
      lessonsDir: "lessons"
    });
    this.projectStore = this.projectDir
      ? new RepoHubStore(this.projectDir, {
          ideasDir: "docs/ideas",
          adrDir: "docs/adr",
          decisionsDir: options.projectLayout?.decisionsDir ?? "docs/decisions",
          lessonsDir: options.projectLayout?.lessonsDir ?? "docs/lessons",
          statePath: options.projectLayout?.statePath ?? "STATE.md",
          handoffPath: options.projectLayout?.handoffPath ?? null,
          decisionsFilePath: options.projectLayout?.decisionsFilePath,
          lessonsFilePath: options.projectLayout?.lessonsFilePath
        })
      : undefined;
  }

  get activeStore(): RepoHubStore {
    return this.projectStore ?? this.globalStore;
  }

  get isGlobalOnly(): boolean {
    return !this.projectStore;
  }

  async ensureSeeded(): Promise<SeedGlobalBrainResult | null> {
    if (!this.autoSeed) return null;
    if (!this.seedPromise) {
      this.seedPromise = seedGlobalBrain(this.brainDir).catch((err) => {
        this.seedPromise = null;
        throw err;
      });
    }
    return this.seedPromise;
  }

  async readGlobalRules(): Promise<string> {
    await this.ensureSeeded();
    return this.globalStore.readRules();
  }

  async readRules(): Promise<string> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.readRules();
  }

  async readProfile(): Promise<string> {
    await this.ensureSeeded();
    return this.globalStore.readProfile();
  }

  async readState(): Promise<string> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.readState();
  }

  async writeState(summary: SessionSummary): Promise<string> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.writeState(summary);
  }

  async appendIdea(idea: IdeaInput): Promise<{ path: string; filename: string }> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.appendIdea(idea);
  }

  async listIdeas(): Promise<IdeaEntry[]> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.listIdeas();
  }

  async addAdr(adr: AdrInput): Promise<AdrResult> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.addAdr(adr);
  }

  async listAdrs(): Promise<AdrEntry[]> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.listAdrs();
  }

  async addDecision(input: CreateDecisionInput): Promise<AddDecisionResult> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.addDecision(input);
  }

  async listDecisions(opts?: {
    status?: DecisionStatus | "all";
    topic?: string;
  }): Promise<DecisionRecord[]> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.listDecisions(opts);
  }

  async getDecision(id: string): Promise<DecisionRecord | null> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.getDecision(id);
  }

  async getDecisionHistory(topicOrSlug: string): Promise<DecisionRecord[]> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.getDecisionHistory(topicOrSlug);
  }

  async addLesson(input: CreateLessonInput): Promise<LessonRecord> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.addLesson(input);
  }

  async listLessons(): Promise<LessonRecord[]> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.listLessons();
  }

  async recordTurn(turn: TurnRecord): Promise<void> {
    return this.activeStore.recordTurn(turn);
  }

  async listPersonas(): Promise<PersonaEntry[]> {
    await this.ensureSeeded();
    const personasDir = path.join(this.brainDir, "personas");
    let entries: string[];
    try {
      entries = await fs.readdir(personasDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw err;
    }

    const mdFiles = entries.filter((f) => f.endsWith(".md")).sort();
    const personas: PersonaEntry[] = [];

    for (const filename of mdFiles) {
      const relPath = `personas/${filename}`;
      const content = await fs.readFile(path.join(this.brainDir, relPath), "utf8");
      const id = filename.replace(/\.md$/, "");
      const handleMatch = content.match(/^- Handle:\s*(.+)$/m);
      const roleMatch = content.match(/^- Role:\s*(.+)$/m);
      const headingMatch = content.match(/^#\s+(.+)$/m);

      const handle = handleMatch?.[1]?.trim() || `@${id}`;
      const rawHeading = headingMatch?.[1]?.trim() || id;
      const cleanedName = rawHeading
        .replace(new RegExp(`^${escapeRegExp(handle)}\\s*[—:-]?\\s*`, "i"), "")
        .trim();
      const firstLine = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0 && !l.startsWith("#"));
      const role = roleMatch?.[1]?.trim() || cleanedName || firstLine || id;

      personas.push({
        id,
        handle,
        name: cleanedName || id,
        role,
        filename,
        path: relPath,
        content
      });
    }

    return personas;
  }

  async getSummary(): Promise<WorkspaceContextSummary> {
    if (this.isGlobalOnly) {
      await this.ensureSeeded();
    }
    return this.activeStore.getSummary();
  }

  /**
   * The brain's Tier 1 block (ADR 0042): sanitised `core.md` plus the topic index, wrapped in
   * `<user_memory_data>`. Empty when there is no `core.md` or it was refused.
   */
  async readBrainCoreBlock(): Promise<{ text: string; issues: BrainIssue[] }> {
    const [loaded, topics] = await Promise.all([loadBrainCore(this.brainDir), listCloudSafeTopics(this.brainDir)]);
    return { text: renderCloudCore(loaded.text, topics.topics, this.brainDir), issues: [...loaded.issues, ...topics.issues] };
  }

  /**
   * @param opts.omitCore leave the brain core out because the engine already gets it another
   *   way (Claude's `--append-system-prompt-file`, or an installed user-level rules file), so it
   *   is never sent twice.
   */
  async buildContextBundleWithMeta(
    maxChars = this.defaultMaxChars,
    opts?: { mode?: "full" | "global-only"; omitCore?: boolean }
  ): Promise<ContextBundleResult> {
    await this.ensureSeeded();
    const globalOnlyMode = this.isGlobalOnly || opts?.mode === "global-only";
    const coreBlock = await this.readBrainCoreBlock();
    const brainIssues: BrainIssue[] = [...coreBlock.issues];

    const [
      globalRules,
      globalProfile,
      globalDecisions,
      globalAdrs,
      globalLessons,
      globalIdeas,
      personas,
      globalState,
      globalTurns
    ] = await Promise.all([
      this.globalStore.readRules(),
      this.globalStore.readProfile(),
      this.globalStore.listDecisions({ status: "current" }),
      this.isGlobalOnly ? this.globalStore.listAdrs() : Promise.resolve([]),
      this.globalStore.listLessons(),
      this.globalStore.listIdeas(),
      this.listPersonas(),
      this.isGlobalOnly ? this.globalStore.readState() : Promise.resolve(""),
      this.isGlobalOnly ? this.globalStore.readRecentTurns(3) : Promise.resolve([])
    ]);

    // Static Global Brain Layer 1 first for KV-cache prefix stability across repos/turns.
    // The brain core leads and is never truncated (ADR 0042 decision 5).
    const globalSections: BundleSectionSpec[] = [];
    if (coreBlock.text && !opts?.omitCore) {
      globalSections.push({
        layer: "global",
        kind: "core",
        label: "Brain core (core.md)",
        path: "core.md",
        text: `=== LUKA'S BRAIN (core.md) ===\n${coreBlock.text}`
      });
    }
    if (globalProfile.trim()) {
      globalSections.push({
        layer: "global",
        kind: "profile",
        label: "Global Profile (PROFILE.md)",
        path: "PROFILE.md",
        text: `=== GLOBAL PROFILE (PROFILE.md) ===\n${globalProfile.trim()}`
      });
    }
    if (globalRules.trim()) {
      globalSections.push({
        layer: "global",
        kind: "rules",
        label: "Global Rules (AGENTS.md)",
        path: "AGENTS.md",
        text: `=== GLOBAL RULES (AGENTS.md) ===\n${globalRules.trim()}`
      });
    }
    if (globalDecisions.length > 0) {
      const decisionLines = globalDecisions
        .map((d) => `- [${d.topic}] ${d.decision}${d.why ? ` (Why: ${d.why})` : ""}`)
        .join("\n");
      globalSections.push({
        layer: "global",
        kind: "decisions",
        label: "Global Current Decisions",
        path: "decisions",
        text: `=== GLOBAL CURRENT DECISIONS ===\n${decisionLines}`
      });
    }
    if (globalAdrs.length > 0) {
      const recentAdrs = globalAdrs
        .slice(0, 5)
        .map((a) => `- ${String(a.number).padStart(4, "0")}. ${a.title}`)
        .join("\n");
      globalSections.push({
        layer: "global",
        kind: "adrs",
        label: "Global Recent ADRs",
        path: "adr",
        text: `=== GLOBAL RECENT ADRS ===\n${recentAdrs}`
      });
    }
    if (globalLessons.length > 0) {
      const lessonLines = globalLessons
        .slice(0, 10)
        .map((l) => `- [${l.title}] ${l.lesson}`)
        .join("\n");
      globalSections.push({
        layer: "global",
        kind: "lessons",
        label: "Global Lessons",
        path: "lessons",
        text: `=== GLOBAL LESSONS ===\n${lessonLines}`
      });
    }
    if (personas.length > 0) {
      const personaLines = personas.map((p) => `- ${p.handle} (${p.role})`).join("\n");
      globalSections.push({
        layer: "global",
        kind: "personas",
        label: "Available Personas",
        path: "personas",
        text: `=== AVAILABLE PERSONAS ===\n${personaLines}`
      });
    }
    if (globalIdeas.length > 0) {
      const recent = globalIdeas
        .slice(0, this.isGlobalOnly ? 5 : 3)
        .map((i) => `- [${i.date}] (${i.agent}) ${i.title}`)
        .join("\n");
      globalSections.push({
        layer: "global",
        kind: "ideas",
        label: "Global Recent Ideas",
        path: "ideas",
        text: `=== GLOBAL RECENT IDEAS ===\n${recent}`
      });
    }

    if (globalOnlyMode) {
      if (this.isGlobalOnly && globalState.trim()) {
        globalSections.push({
          layer: "global",
          kind: "state",
          label: "Global State (STATE.md)",
          path: "STATE.md",
          text: `=== GLOBAL STATE (STATE.md) ===\n${compactStateForBundle(globalState)}`
        });
      }
      if (this.isGlobalOnly && globalTurns.length > 0) {
        const turnLines = globalTurns
          .map((t) => `- [${t.agent}] ${t.output.slice(0, 300)}`)
          .join("\n");
        if (turnLines) {
          globalSections.push({
            layer: "global",
            kind: "turns",
            label: "Global Recent Turns",
            path: ".hub/turns.jsonl",
            text: `=== GLOBAL RECENT TURNS ===\n${turnLines}`
          });
        }
      }

      const killed = this.projectDir ? await this.killedIdeasSection() : undefined;
      return withIssues(
        finalizeSections(sanitizeSections(globalSections, brainIssues), killed ? [killed] : [], maxChars),
        brainIssues
      );
    }

    // Two-layer mode: Static Global Brain + Static Project Knowledge -> Volatile Project Tail.
    const projectStore = this.projectStore!;
    const [
      projRules,
      projState,
      projHandoff,
      projIdeas,
      projDecisions,
      projDecisionsMd,
      projLessons,
      projAdrs,
      projTurns
    ] = await Promise.all([
      projectStore.readRules(),
      projectStore.readState(),
      projectStore.readHandoff(),
      projectStore.listIdeas(),
      projectStore.listDecisions({ status: "current" }),
      projectStore.readDecisionsMarkdown(),
      projectStore.listLessons(),
      projectStore.listAdrs(),
      projectStore.readRecentTurns(3)
    ]);

    const projectSections: BundleSectionSpec[] = [];
    if (projRules.trim()) {
      projectSections.push({
        layer: "project",
        kind: "rules",
        label: "Project Rules (AGENTS.md)",
        path: "AGENTS.md",
        text: `=== PROJECT RULES (AGENTS.md) ===\n${projRules.trim()}`
      });
    }
    if (projDecisions.length > 0) {
      const lines = projDecisions
        .map((d) => `- [${d.topic}] ${d.decision}${d.why ? ` (Why: ${d.why})` : ""}`)
        .join("\n");
      projectSections.push({
        layer: "project",
        kind: "decisions",
        label: "Project Current Decisions",
        path: projectStore.decisionsDir,
        text: `=== PROJECT CURRENT DECISIONS ===\n${lines}`
      });
    } else if (projDecisionsMd.trim() && projectStore.decisionsFilePath) {
      projectSections.push({
        layer: "project",
        kind: "decisions",
        label: `Project Decisions (${projectStore.decisionsFilePath})`,
        path: projectStore.decisionsFilePath,
        text: `=== PROJECT DECISIONS (${projectStore.decisionsFilePath}) ===\n${truncateText(projDecisionsMd.trim(), 1800).text}`
      });
    }
    // Always include recent ADRs even when docs/decisions/ also has entries.
    if (projAdrs.length > 0) {
      const recentProjAdrs = projAdrs
        .slice(0, 6)
        .map((a) => `- ${String(a.number).padStart(4, "0")}. ${a.title}`)
        .join("\n");
      projectSections.push({
        layer: "project",
        kind: "adrs",
        label: "Project Recent ADRs",
        path: projectStore.adrDir,
        text: `=== PROJECT RECENT ADRS ===\n${recentProjAdrs}`
      });
    }
    if (projLessons.length > 0) {
      const lines = projLessons
        .slice(0, 10)
        .map((l) => `- [${l.title}] ${l.lesson}`)
        .join("\n");
      projectSections.push({
        layer: "project",
        kind: "lessons",
        label: "Project Lessons",
        path: projectStore.lessonsFilePath ?? projectStore.lessonsDir,
        text: `=== PROJECT LESSONS ===\n${lines}`
      });
    }
    const killed = await this.killedIdeasSection();
    if (killed) projectSections.push(killed);
    if (projIdeas.length > 0) {
      const recentProjIdeas = projIdeas
        .slice(0, 5)
        .map((i) => `- [${i.date}] (${i.agent}) ${i.title}`)
        .join("\n");
      projectSections.push({
        layer: "project",
        kind: "ideas",
        label: "Project Recent Ideas",
        path: projectStore.ideasDir,
        text: `=== PROJECT RECENT IDEAS ===\n${recentProjIdeas}`
      });
    }
    // Volatile working state & handoff at the end of the bundle so static prefixes stay cache-warm.
    if (projState.trim()) {
      projectSections.push({
        layer: "project",
        kind: "state",
        label: `Project State (${projectStore.statePath})`,
        path: projectStore.statePath,
        text: `=== PROJECT STATE (${projectStore.statePath}) ===\n${compactStateForBundle(projState)}`
      });
    }
    if (projHandoff.trim() && projectStore.handoffPath) {
      projectSections.push({
        layer: "project",
        kind: "handoff",
        label: `Project Handoff (${projectStore.handoffPath})`,
        path: projectStore.handoffPath,
        text: `=== PROJECT HANDOFF (${projectStore.handoffPath}) ===\n${truncateText(projHandoff.trim(), 1500).text}`
      });
    }
    if (projTurns.length > 0) {
      const turnLines = projTurns
        .map((t) => `- [${t.agent}] ${t.output.slice(0, 300)}`)
        .join("\n");
      if (turnLines) {
        projectSections.push({
          layer: "project",
          kind: "turns",
          label: "Project Recent Turns",
          path: ".hub/turns.jsonl",
          text: `=== PROJECT RECENT TURNS ===\n${turnLines}`
        });
      }
    }

    return withIssues(
      finalizeSections(sanitizeSections(globalSections, brainIssues), projectSections, maxChars),
      brainIssues
    );
  }

  /** The repo's `rejected` ledger rows as one bounded section (ADR 0042 decision 7). */
  private async killedIdeasSection(): Promise<BundleSectionSpec | undefined> {
    if (!this.projectDir) return undefined;
    const text = formatKilledIdeas(await readRepoKilledIdeas(this.projectDir));
    if (!text) return undefined;
    return { layer: "project", kind: "killed-ideas", label: "Project killed ideas", path: "docs/research", text };
  }

  async buildContextBundle(maxChars = this.defaultMaxChars): Promise<string> {
    const result = await this.buildContextBundleWithMeta(maxChars);
    return result.bundle;
  }
}

/**
 * Runs every Global Brain section through the memory sanitizer (ADR 0042 decision 12). A
 * section with BiDi or Tag characters is dropped whole and reported, never cleaned and sent.
 */
function sanitizeSections(sections: BundleSectionSpec[], issues: BrainIssue[]): BundleSectionSpec[] {
  const out: BundleSectionSpec[] = [];
  for (const section of sections) {
    if (section.kind === "core") {
      out.push(section); // already sanitised by loadBrainCore
      continue;
    }
    const result = sanitizeMemoryText(section.text);
    if (result.hardReject) {
      issues.push({
        id: `brain-reject:${section.path}`,
        level: "error",
        title: `${section.label} was left out`,
        line: `It holds hidden characters (${result.findings.join(", ")}) that can carry instructions no one can see. Find them in ${section.path} and remove them.`
      });
      continue;
    }
    out.push({ ...section, text: result.text });
  }
  return out;
}

function withIssues(result: ContextBundleResult, issues: BrainIssue[]): ContextBundleResult {
  return issues.length > 0 ? { ...result, brainIssues: issues } : result;
}

function sourceOf(s: BundleSectionSpec, truncated = false): ContextBundleSource {
  return { layer: s.layer, kind: s.kind, label: s.label, path: s.path, chars: s.text.length, truncated };
}

/**
 * Packs the bundle inside `maxChars`. The brain core, when present, is reserved first and kept
 * whole; everything else shares what is left, with the dynamic tail trimmed first.
 */
function finalizeSections(
  globalSections: BundleSectionSpec[],
  projectSections: BundleSectionSpec[],
  maxChars: number
): ContextBundleResult {
  const core = globalSections[0]?.kind === "core" ? globalSections[0] : undefined;
  if (core && maxChars > core.text.length + 2) {
    const rest = packSections(globalSections.slice(1), projectSections, maxChars - core.text.length - 2);
    const bundle = rest.bundle ? `${core.text}\n\n${rest.bundle}` : core.text;
    return {
      bundle,
      usedChars: bundle.length,
      maxChars,
      truncated: rest.truncated,
      sources: [sourceOf(core), ...rest.sources]
    };
  }
  const packed = packSections(globalSections, projectSections, maxChars);
  return { ...packed, maxChars };
}

function packSections(
  globalSections: BundleSectionSpec[],
  projectSections: BundleSectionSpec[],
  maxChars: number
): ContextBundleResult {
  const allSections = [...globalSections, ...projectSections];
  const fullJoined = allSections.map((s) => s.text).join("\n\n");

  if (maxChars <= 0) {
    return {
      bundle: "",
      usedChars: 0,
      maxChars,
      truncated: fullJoined.length > 0,
      sources: []
    };
  }

  if (fullJoined.length <= maxChars) {
    return {
      bundle: fullJoined,
      usedChars: fullJoined.length,
      maxChars,
      truncated: false,
      sources: allSections.map((s) => ({
        layer: s.layer,
        kind: s.kind,
        label: s.label,
        path: s.path,
        chars: s.text.length,
        truncated: false
      }))
    };
  }

  // Tiny cap fallback
  if (maxChars <= 80) {
    const clipped = truncateText(fullJoined, maxChars);
    const sources: ContextBundleSource[] = [];
    let offset = 0;
    for (const s of allSections) {
      if (offset >= clipped.text.length) break;
      const used = Math.min(s.text.length, clipped.text.length - offset);
      sources.push({
        layer: s.layer,
        kind: s.kind,
        label: s.label,
        path: s.path,
        chars: used,
        truncated: used < s.text.length || offset + used >= clipped.text.length
      });
      offset += s.text.length + 2;
    }
    return {
      bundle: clipped.text,
      usedChars: clipped.text.length,
      maxChars,
      truncated: true,
      sources
    };
  }

  if (projectSections.length === 0) {
    const packed = packLayerSections(globalSections, maxChars);
    const finalText =
      packed.text.length > maxChars ? truncateText(packed.text, maxChars).text : packed.text;
    return {
      bundle: finalText,
      usedChars: finalText.length,
      maxChars,
      truncated: true,
      sources: packed.sources
    };
  }

  const globalRawText = globalSections.map((s) => s.text).join("\n\n");
  const projectRawText = projectSections.map((s) => s.text).join("\n\n");
  const hasBoth = globalRawText.length > 0 && projectRawText.length > 0;
  const layerSepLen = hasBoth ? 2 : 0;

  let globalCap = Math.min(globalRawText.length, Math.floor(maxChars * 0.4));
  let projectCap = Math.max(0, maxChars - layerSepLen - globalCap);

  if (projectRawText.length < projectCap) {
    projectCap = projectRawText.length;
    globalCap = Math.max(0, maxChars - layerSepLen - projectCap);
  }

  const packedGlobal = packLayerSections(globalSections, globalCap);
  const packedProject = packLayerSections(projectSections, projectCap);

  const combinedParts = [packedGlobal.text, packedProject.text].filter(Boolean);
  let bundle = combinedParts.join("\n\n");
  if (bundle.length > maxChars) {
    bundle = truncateText(bundle, maxChars).text;
  }

  return {
    bundle,
    usedChars: bundle.length,
    maxChars,
    truncated: true,
    sources: [...packedGlobal.sources, ...packedProject.sources]
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
