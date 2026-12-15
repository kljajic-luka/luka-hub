// Compatibility barrel (ADR 0070 A10): the web types live in shared/types/<domain>.ts. Import from there in new code.
export type * from "./shared/types/workspace.ts";
export type * from "./shared/types/agents.ts";
export type * from "./shared/types/learning.ts";
export type * from "./shared/types/messages.ts";
export type * from "./shared/types/autoRuns.ts";
export type * from "./shared/types/autoRunStats.ts";
export type * from "./shared/types/autoRunGlance.ts";
export type * from "./shared/types/hub.ts";
export type * from "./shared/types/context.ts";
export type * from "./shared/types/changes.ts";
export type * from "./shared/types/runs.ts";
export type * from "./shared/types/accounts.ts";
export type * from "./shared/types/btw.ts";
export type * from "./shared/types/brief.ts";
export { PROJECT_COLORS } from "./shared/types/workspace.ts";
