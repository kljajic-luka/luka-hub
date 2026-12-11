import type { MessageRecord } from "../db.js";

/**
 * The `hub-research` block (ADR 0044, decision 3): an agent ends its reply with it only
 * after Luka says to send. A JSON header, a `---` line, then the prompt as Luka approved it.
 * The fence is four backticks so a prompt holding code fences survives; any fence of three
 * or more works as long as the closing fence has the same length.
 *
 * ````hub-research
 * { "title": "Subject: the question", "area": "ux", "topic": "premium-motion-feel", "depth": "standard", "parent": null }
 * ---
 * <the prompt>
 * ````
 */

export const RESEARCH_DEPTHS = ["standard", "max"] as const;
export type ResearchDepth = (typeof RESEARCH_DEPTHS)[number];

/** The hub's own area list (`docs/research/README.md`), used when a repo has none yet. */
export const DEFAULT_RESEARCH_AREAS = ["strategy", "agents", "autorun", "threads", "ux", "mobile", "memory", "infra"];

export const MAX_FOLDER_CHARS = 60;
const MAX_TITLE_CHARS = 200;
const MAX_PROMPT_CHARS = 60_000;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PARENT_FOLDER = /^(\d{4}-\d{2}-\d{2})-([a-z]+)-([a-z0-9]+(?:-[a-z0-9]+)+)$/;

export interface ResearchBlock {
  title: string;
  area: string;
  topic: string;
  depth: ResearchDepth;
  /** An earlier report's folder this run goes deeper on. */
  parent: string | null;
  prompt: string;
}

export type ResearchBlockParse =
  | { found: false }
  | { found: true; ok: true; block: ResearchBlock }
  | { found: true; ok: false; errors: string[] };

const FENCE = /^(`{3,})hub-research[ \t]*$/;

/** The raw text of every `hub-research` block in `text`. */
function findBlocks(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = FENCE.exec(lines[i].trim());
    if (!open) continue;
    const fence = open[1];
    let end = i + 1;
    while (end < lines.length && lines[end].trim() !== fence) end += 1;
    blocks.push(lines.slice(i + 1, end).join("\n"));
    i = end;
  }
  return blocks;
}

/** `YYYY-MM-DD` of `now` in UTC, the date a folder would get. */
export function researchDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function researchFolderName(day: string, block: Pick<ResearchBlock, "area" | "topic">): string {
  return `${day}-${block.area}-${block.topic}`;
}

export function parseResearchBlock(
  text: string,
  opts: { areas?: readonly string[]; today?: string } = {}
): ResearchBlockParse {
  const raw = findBlocks(text);
  if (raw.length === 0) return { found: false };
  if (raw.length > 1) {
    return { found: true, ok: false, errors: ["a reply may hold only one hub-research block"] };
  }
  const areas = opts.areas && opts.areas.length > 0 ? opts.areas : DEFAULT_RESEARCH_AREAS;
  const body = raw[0];
  const errors: string[] = [];

  const split = /^-{3,}[ \t]*$/m.exec(body);
  if (!split) {
    return { found: true, ok: false, errors: ["put a line with only --- between the JSON header and the prompt"] };
  }
  const header = body.slice(0, split.index).trim();
  const prompt = body.slice(split.index + split[0].length).trim();

  let meta: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(header);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    meta = parsed as Record<string, unknown>;
  } catch {
    return { found: true, ok: false, errors: ["the header above --- must be one JSON object"] };
  }

  const title = typeof meta.title === "string" ? meta.title.trim() : "";
  if (!title) errors.push("title is missing");
  else if (title.length > MAX_TITLE_CHARS) errors.push(`title is longer than ${MAX_TITLE_CHARS} characters`);
  else if (!/\S: \S/.test(title)) errors.push('title must read "<Subject>: <the question it answers>"');

  const area = typeof meta.area === "string" ? meta.area.trim() : "";
  if (!areas.includes(area)) errors.push(`area must be one of ${areas.join(", ")} (got "${area || "nothing"}")`);

  const depthRaw = meta.depth === undefined || meta.depth === null ? "standard" : meta.depth;
  const depth = typeof depthRaw === "string" ? depthRaw.trim().toLowerCase() : "";
  if (!(RESEARCH_DEPTHS as readonly string[]).includes(depth)) errors.push('depth must be "standard" or "max"');

  let parent: string | null = null;
  if (meta.parent !== undefined && meta.parent !== null && meta.parent !== "" && meta.parent !== "none") {
    const value = typeof meta.parent === "string" ? meta.parent.trim() : "";
    if (!PARENT_FOLDER.test(value)) errors.push("parent must be an earlier report's folder name (<date>-<area>-<topic>) or null");
    else parent = value;
  }

  const topic = typeof meta.topic === "string" ? meta.topic.trim() : "";
  const words = topic.split("-").length;
  if (!KEBAB.test(topic)) {
    errors.push("topic must be lowercase kebab-case words");
  } else if (parent) {
    // A deeper run extends the parent's topic by one or two words.
    const parentTopic = PARENT_FOLDER.exec(parent)?.[3] ?? "";
    const extra = topic.startsWith(`${parentTopic}-`) ? topic.slice(parentTopic.length + 1).split("-").length : 0;
    if (extra < 1 || extra > 2) errors.push(`topic must extend the parent's topic "${parentTopic}" by one or two words`);
  } else if (words < 2 || words > 4) {
    errors.push("topic must be 2 to 4 words that name the subject");
  }
  if (KEBAB.test(topic) && area) {
    const folder = researchFolderName(opts.today ?? "0000-00-00", { area, topic });
    if (folder.length > MAX_FOLDER_CHARS) errors.push(`the folder name ${folder} is longer than ${MAX_FOLDER_CHARS} characters`);
  }

  if (!prompt) errors.push("the prompt below --- is empty");
  else if (prompt.length > MAX_PROMPT_CHARS) errors.push(`the prompt is longer than ${MAX_PROMPT_CHARS} characters`);
  if (/^#{1,6}\s*Report format \(required\)/im.test(prompt)) {
    errors.push("leave out the report format section; the hub appends it");
  }

  if (errors.length > 0) return { found: true, ok: false, errors };
  return { found: true, ok: true, block: { title, area, topic, depth: depth as ResearchDepth, parent, prompt } };
}

export function buildResearchRepairPrompt(errors: readonly string[], areas: readonly string[] = DEFAULT_RESEARCH_AREAS): string {
  return [
    "Your last reply ended with a `hub-research` block the hub could not send:",
    ...errors.slice(0, 8).map((e) => `- ${e}`),
    "",
    "Reply with only the corrected block. Keep the same prompt, word for word; fix only what is listed.",
    "````hub-research",
    '{ "title": "<Subject>: <the question it answers>", "area": "ux", "topic": "two-to-four-words", "depth": "standard", "parent": null }',
    "---",
    "<the prompt, exactly as Luka approved it>",
    "````",
    `area: ${areas.join(" | ")}. depth: standard, or max when Luka asked for it. parent: null, or an earlier report's folder.`
  ].join("\n");
}

/**
 * Where a reply with a block stands (one repair per block, as for turn cards in ADR 0041):
 * - `repair`: the hub asked this agent to fix its block, and this reply is the answer.
 * - `answer`: the reply answers Luka directly, so he could have said "send it".
 * - `autonomous`: another speaker came between Luka and this reply; the hub doesn't send.
 */
export function researchReplyContext(
  messages: readonly MessageRecord[],
  messageId: string,
  agent: string
): "repair" | "answer" | "autonomous" {
  const at = messages.findIndex((m) => m.id === messageId);
  const before = at < 0 ? messages : messages.slice(0, at);
  const who = agent.toLowerCase();
  for (let i = before.length - 1; i >= 0; i -= 1) {
    const m = before[i];
    if (m.role === "user") return "answer";
    if (m.role === "system") {
      if (m.metadata?.researchRepair === true && String(m.metadata.speaker ?? "").toLowerCase() === who) {
        return "repair";
      }
      continue;
    }
    if (m.role === "assistant" && m.metadata?.pending === true) continue;
    return "autonomous";
  }
  return "autonomous";
}
