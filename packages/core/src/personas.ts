import type { GrokPersonaMeta, PersonaEntry } from "./types.js";

/**
 * Role cards (ADR 0041, decision 1): a persona is a role sheet (voice, duties,
 * allowed tools), separate from the engine that runs it. The speaker id `pm`
 * runs on the thread's engine (a fast local one by default); `grok-pm` is the
 * same card pinned to Grok Bot.
 */

export const PERSONA_TOOLS = ["read", "web"] as const;
export type PersonaTool = (typeof PERSONA_TOOLS)[number];

/** Where a persona turn runs. `claude` and `antigravity` are the local engines. */
export const PERSONA_ENGINES = ["claude", "antigravity", "grok"] as const;
export type PersonaEngine = (typeof PERSONA_ENGINES)[number];

export function isPersonaEngine(value: unknown): value is PersonaEngine {
  return typeof value === "string" && (PERSONA_ENGINES as readonly string[]).includes(value);
}

export interface RoleCard {
  /** Role id without the engine prefix, e.g. `pm`. */
  id: string;
  /** `@pm` */
  handle: string;
  name: string;
  role: string;
  voice: string | null;
  duties: string[];
  tools: PersonaTool[];
  /** The persona file's markdown without its heading and handle line. */
  instructions: string;
  /** The persona file's markdown as written. */
  content: string;
}

/** Names that are speakers or agents already, so no persona file may claim them. */
const RESERVED_ROLE_IDS = new Set([
  "agy",
  "antigravity",
  "auto",
  "claude",
  "grok",
  "grok-model",
  "hub",
  "luka",
  "model",
  "none",
  "persona",
  "session"
]);

function cleanId(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

/** `@grok-pm`, `grok-pm` and `pm` are all the role `pm`. */
export function roleIdOf(speaker: string): string {
  const clean = cleanId(speaker);
  return clean.startsWith("grok-") && clean !== "grok-model" ? clean.slice(5) : clean;
}

export function isGrokPinnedSpeaker(speaker: string): boolean {
  const clean = cleanId(speaker);
  return clean.startsWith("grok-") && clean !== "grok-model";
}

function fieldLine(content: string, label: string): string | null {
  const match = content.match(new RegExp(`^- ${label}:[ \\t]*(.+)$`, "im"));
  return match?.[1]?.trim() || null;
}

function sectionBullets(content: string, heading: string): string[] {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${heading}\\s*$`, "i").test(line));
  if (start < 0) return [];
  const bullets: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    const bullet = line.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim();
    if (bullet) bullets.push(bullet);
  }
  return bullets;
}

/** `- Tools: read, web` (or `none`). A card that says nothing may only read the repo. */
function parseTools(content: string): PersonaTool[] {
  const raw = fieldLine(content, "Tools");
  if (raw === null) return ["read"];
  const named = new Set(raw.toLowerCase().split(/[,\s]+/));
  return PERSONA_TOOLS.filter((tool) => named.has(tool));
}

function toRoleCard(entry: PersonaEntry): RoleCard {
  const id = roleIdOf(entry.id);
  const instructions = entry.content
    .split(/\r?\n/)
    .filter((line) => !/^#\s/.test(line) && !/^- (Handle|Tools|Voice):/i.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const duties = sectionBullets(entry.content, "Duties");
  return {
    id,
    handle: `@${id}`,
    name: entry.name,
    role: entry.role,
    voice: fieldLine(entry.content, "Voice"),
    duties: duties.length ? duties : sectionBullets(entry.content, "Focus"),
    tools: parseTools(entry.content),
    instructions,
    content: entry.content
  };
}

/** One card per role. `pm.md` wins over `grok-pm.md` when both exist. */
export function buildRoleCards(entries: readonly PersonaEntry[]): RoleCard[] {
  const byId = new Map<string, { card: RoleCard; plain: boolean }>();
  for (const entry of entries) {
    const id = roleIdOf(entry.id);
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || RESERVED_ROLE_IDS.has(id)) continue;
    const plain = cleanId(entry.id) === id;
    if (byId.get(id)?.plain && !plain) continue;
    byId.set(id, { card: toRoleCard(entry), plain });
  }
  return [...byId.values()].map((v) => v.card).sort((a, b) => a.id.localeCompare(b.id));
}

export function findRoleCard(cards: readonly RoleCard[], speaker: string): RoleCard | undefined {
  const id = roleIdOf(speaker);
  return cards.find((card) => card.id === id);
}

/** Speaker identity for a card on a local engine (`@pm`) or on Grok Bot (`@grok-pm`). */
export function rolePersonaMeta(card: RoleCard, engine: PersonaEngine): GrokPersonaMeta {
  const id = engine === "grok" ? `grok-${card.id}` : card.id;
  return { id, handle: `@${id}`, name: card.name, role: card.role, content: card.content };
}
