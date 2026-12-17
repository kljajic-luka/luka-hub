/**
 * The words people use for each action (ADR 0075, "One action, two ways to find it"). More tools
 * on the phone and the ⌘K palette read this one table, so "quota" finds Usage and "diff" finds
 * Review changes in both. Keys are More tools' keys; `COMMAND_ACTION` names the command for each.
 */
const ACTION_WORDS = {
  brief: "plan morning today brief",
  ci: "github checks builds pr pull requests ci",
  health: "status engines agents alerts health",
  usage: "quota limits allowance accounts usage",
  jobs: "automations supervisor schedules background jobs auto-runs",
  digest: "brain suggestions lessons digest weekly",
  tidy: "archive restore clean",
  tidyPrompt: "rewrite clean refine draft prompt tidy up",
  settings: "settings preferences configuration",
  update: "version release upgrade install",
  brain: "notes sync pull push memory brain",
  search: "find palette jump command search",
  drawer: "sidebar list archive projects threads",
  inspector: "context files health changes panel",
  changes: "diff git review uncommitted changes",
  files: "outputs downloads attachments files",
  context: "tokens window memory context",
  handOff: "hand off handoff continue another engine",
  transcript: "density detail compact verbose transcript",
  newThread: "start new chat compose thread",
  home: "inbox start home",
  needsYou: "attention waiting next needs you",
  theme: "dark light appearance mode theme",
  sound: "sounds audio mute",
  friction: "feedback friction annoying got in my way",
  capture: "note idea capture",
  decision: "adr decision record architecture",
  calm: "layout calm classic legacy"
} as const satisfies Record<string, string>;

type ActionKey = keyof typeof ACTION_WORDS;

/** The palette command that is each shared action. */
const COMMAND_ACTION: Record<string, ActionKey> = {
  search: "search",
  settings: "settings",
  "tidy-prompt": "tidyPrompt",
  home: "home",
  "new-thread": "newThread",
  "auto-runs": "jobs",
  "next-needs-you": "needsYou",
  "hand-off": "handOff",
  "cap-idea": "capture",
  "cap-adr": "decision",
  "new-decision": "decision",
  friction: "friction",
  "annoying-effect": "friction",
  "sync-brain": "brain",
  "brain-digest": "digest",
  "diff-drawer": "changes",
  "toggle-sidebar": "drawer",
  "toggle-inspector": "inspector",
  "open-outputs": "files",
  "open-context": "context",
  "open-health": "health",
  usage: "usage",
  "transcript-detail": "transcript",
  "toggle-theme": "theme",
  "toggle-sound": "sound",
  "toggle-calm-ui": "calm"
};

export function actionWords(key: string): string {
  return (ACTION_WORDS as Record<string, string>)[key] ?? "";
}

export function commandWords(commandId: string): string {
  if (commandId.startsWith("tool-")) return actionWords(commandId.slice(5));
  const key = COMMAND_ACTION[commandId];
  return key ? ACTION_WORDS[key] : "";
}
