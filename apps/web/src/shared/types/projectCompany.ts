/** The project card on Home (ADR 0045): proposals waiting for Go, Later or Never, and the runs. */
export interface ProjectProposal {
  id: number;
  title: string;
  isNew: boolean;
  note?: string;
  shot?: string;
  lastRun?: ProjectRun;
}

export interface ProjectRun {
  id: string;
  findingId: number;
  title: string;
  status: "working" | "ready" | "merged" | "failed" | "closed" | "resolved";
  step?: string;
  startedAt: string;
  prUrl?: string;
  prNumber?: number;
  reason?: string;
  summary?: string;
  checks?: {
    gate: "passed" | "failed";
    tests: "passed" | "failed";
    stillFailing: number;
    retried?: string;
    screens: {
      compared: number;
      added: number;
      missing: number;
      changed: { name: string; changed: number; before?: string; after?: string; diff?: string }[];
    };
  };
}

export interface ProjectCompany {
  workspaceId?: string;
  id: string;
  name: string;
  repo: string;
  sweep: { status: "running" | "done" | "failed"; at: string; sha?: string; reason?: string } | null;
  proposals: ProjectProposal[];
  more: number;
  queued: { id: number; title: string }[];
  waiting: string | null;
  runs: ProjectRun[];
  canRun: boolean;
}
