import {
  composeTidyFrame,
  tidyChoiceQuestion,
  type TidyFrameChoice,
  type TidyFrameContext,
  type TidyFrameQuestion,
  type TidyRefChip,
  type TidyRefChoice
} from "@luka-ai-hub/core";
import path from "node:path";
import type { TidyChipQuestion } from "../../tidy/cleanPrompt.js";
import { resolveTidyRefPaths } from "../../tidy/grounding.js";
import { type TidyIndex, TidyIndexes } from "../../tidy/tidyIndex.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** Tidy up's frame on his saved message: the thread shows his words, with the frame behind them. */
export function tidyFrameMetadata(choice: TidyFrameChoice | null | undefined, context: TidyFrameContext = {}): { metadata?: Record<string, unknown> } {
  const text = choice ? composeTidyFrame(choice, context) : "";
  if (!choice || !text) return {};
  // Only the references that were written are kept, so a retry names the same ones.
  const refs = choice.refs?.filter((p) => context.refs?.some((r) => r.path === p));
  const { refs: _asked, ...rest } = choice;
  return { metadata: { tidyFrame: { ...rest, ...(refs?.length ? { refs } : {}), text } } };
}

/** Tidy up's file index and the frame lookups a send needs (ADR 0061). */
export function createTidyFrame(ctx: Pick<TurnRouteDeps, "db" | "hubDir">) {
  const { db, hubDir } = ctx;
  // Tidy up's derived index of each workspace's files (ADR 0061 decision 3).
  const tidyIndexes = new TidyIndexes(path.join(hubDir, ".hub", "tidy-index"));
  /** The workspace's index, brought up to date. Null where there is no repository to read. */
  async function tidyIndexFor(workspace: { id: string; kind: string; path: string }): Promise<TidyIndex | null> {
    if (workspace.kind !== "repo") return null;
    const index = tidyIndexes.for(workspace.id, workspace.path);
    try {
      await index.refresh();
    } catch (err) {
      // Grounding is an extra: without it Tidy up still cleans and sends.
      console.warn(`[tidy] index not refreshed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    return index;
  }
  /** What a send's frame names: the chosen references, looked up again at this moment. */
  async function tidyFrameRefs(workspace: { id: string; kind: string; path: string }, choice: TidyFrameChoice | null): Promise<TidyRefChip[]> {
    if (!choice?.refs?.length) return [];
    const index = await tidyIndexFor(workspace);
    return index ? resolveTidyRefPaths(index, choice.refs) : [];
  }
  /** The questions a send's frame names, read from the log of the tidy that asked them. */
  async function tidyFrameQuestions(workspace: { id: string; kind: string; path: string }, choice: TidyFrameChoice | null): Promise<TidyFrameQuestion[]> {
    if (!choice?.run) return [];
    const run = db.tidyRuns.get(choice.run);
    if (!run || run.workspaceId !== workspace.id) return [];
    const asked = run.questions as TidyChipQuestion[];
    const choices = run.choices as TidyRefChoice[];
    if (!choices.some((c) => choice.open?.includes(c.id))) return asked;
    const index = await tidyIndexFor(workspace);
    // A file that is gone or was replaced since the tidy is not offered any more.
    const current = choices.flatMap((c) => {
      const options = index ? resolveTidyRefPaths(index, c.options.map((o) => o.path)) : [];
      return options.length ? [tidyChoiceQuestion({ ...c, options })] : [];
    });
    return [...asked, ...current];
  }
  /** Everything a frame choice needs looked up before code can write it. */
  async function tidyFrameContext(workspace: { id: string; kind: string; path: string }, agent: string, choice: TidyFrameChoice | null): Promise<TidyFrameContext> {
    return { agent, refs: await tidyFrameRefs(workspace, choice), questions: await tidyFrameQuestions(workspace, choice) };
  }
  return { tidyFrameContext, tidyIndexFor };
}
