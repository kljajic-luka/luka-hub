import type { PersonaEngine, ThreadMessage } from "../types.ts";

/**
 * Composer selection for a role card (ADR 0041): `persona` runs it on the
 * thread's engine, `grok` pins that turn to Grok Bot. The selected role is
 * kept without a prefix (`pm`).
 */
export const PERSONA_AGENT = "persona";

export const PERSONA_ENGINE_OPTIONS: ReadonlyArray<{
  id: PersonaEngine | null;
  label: string;
  title: string;
}> = [
  { id: null, label: "Fast", title: "The fast local engine that is available (Claude first)" },
  { id: "claude", label: "Claude", title: "Claude Sonnet on your personal login" },
  { id: "antigravity", label: "Antigravity", title: "Antigravity, with its selected model" },
  { id: "grok", label: "Grok Bot", title: "Grok Bot: slower, replies when its automation wakes" }
];

export function isPersonaSelection(agent: string | null | undefined): boolean {
  return agent === PERSONA_AGENT || agent === "grok";
}

/** `@grok-pm`, `grok-pm` and `pm` are all the role `pm`. */
export function roleIdOf(speaker: string): string {
  const clean = speaker.trim().replace(/^@/, "").toLowerCase();
  return clean.startsWith("grok-") && clean !== "grok-model" ? clean.slice(5) : clean;
}

/** The `persona` field of a chat request for this selection. */
export function turnPersonaFor(agent: string | null | undefined, role: string): string | undefined {
  if (agent === "grok") return `grok-${roleIdOf(role)}`;
  return agent === PERSONA_AGENT ? roleIdOf(role) : undefined;
}

/** Who to ask again when a persona's message is retried. Null for coding agents. */
export function personaTargetOf(
  message: Pick<ThreadMessage, "metadata">
): { agent: "grok" | typeof PERSONA_AGENT; persona: string } | null {
  const persona = message.metadata?.personaId;
  if (!persona) return null;
  return { agent: persona.startsWith("grok-") ? "grok" : PERSONA_AGENT, persona };
}

/**
 * The persona a draft addresses, matching the server's mention rules:
 * `@grok-pm` pins Grok Bot, `@pm` uses the thread's engine, code is ignored.
 */
export function detectComposerPersona(
  value: string,
  roleIds: readonly string[]
): { agent: "grok" | typeof PERSONA_AGENT; role: string } | null {
  const text = value
    .replace(
      /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/g,
      "$1 "
    )
    .replace(/(`+)[\s\S]*?\1/g, " ");
  const known = new Set(roleIds.map((id) => id.toLowerCase()));
  let local: string | null = null;
  for (const match of text.matchAll(/(?:^|[\s([{"'])@([a-z0-9_-]+)(?![\w@/-]|\.\w)/gi)) {
    const name = match[1].toLowerCase();
    if (name.startsWith("grok-") && known.has(name.slice(5))) {
      return { agent: "grok", role: name.slice(5) };
    }
    if (!local && known.has(name)) local = name;
  }
  return local ? { agent: PERSONA_AGENT, role: local } : null;
}
