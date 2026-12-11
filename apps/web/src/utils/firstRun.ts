/**
 * First-run and empty states (ADR 0048 B5, report slice 9): one learning cue, one primary
 * action, and a sample task, following NN/g's three ingredients (system status, learning
 * cues, direct pathways). The words live here so every surface says the same thing.
 */
import type { WorkspaceKind } from "../types.ts";

export const THREAD_CUE = "Threads are tasks you give an agent. Start one with ⌘N.";
export const HOME_IDLE = "No agents running. Start a thread from a project.";

interface ProjectLike {
  name: string;
  kind: WorkspaceKind;
}

/** "Try a sample task": safe, read-only, and useful on day one. Lands in the message box, unsent. */
export function sampleTask(project: ProjectLike): { title: string; draft: string } {
  if (project.kind === "repo") {
    return {
      title: `Tour of ${project.name}`,
      draft: `Read ${project.name} and tell me in plain words what it does, how to run it, and three small first tasks worth doing. Don't change any files.`
    };
  }
  if (project.kind === "scratch") {
    return {
      title: "Brainstorm",
      draft: "Help me brainstorm. Ask me three short questions about what I'm trying to do, then give me five ideas, best first."
    };
  }
  return {
    title: "What's in my brain",
    draft: "Read my Global Brain and summarise what I decided and learned recently, then list the open questions I should settle next."
  };
}

/** Three example prompts for an empty thread, specific to the project. Clicking one fills the box. */
export function examplePrompts(project: ProjectLike): string[] {
  if (project.kind === "repo") {
    return [
      `Explain how ${project.name} is put together and how to run it.`,
      `Read STATE.md and plan the next step from it.`,
      `Find the riskiest part of ${project.name} and suggest one small fix.`
    ];
  }
  if (project.kind === "scratch") {
    return ["Help me name a new project.", "Turn these notes into a short plan: ", "Give me three ways to approach this problem: "];
  }
  return [
    "Summarise what I decided this week.",
    "Which lessons keep coming up? Suggest one rule.",
    "What's still open in STATE.md?"
  ];
}
