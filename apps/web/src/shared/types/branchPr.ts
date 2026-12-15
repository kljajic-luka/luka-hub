export type PrCheckStatus = "passing" | "pending" | "failing" | "none";

export interface BranchPrInfo {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED" | string;
  isDraft: boolean;
  mergeable: string;
  headRefOid?: string;
  headRefName: string;
  baseRefName: string;
  checkStatus: PrCheckStatus;
  failingChecks: string[];
  totalChecks: number;
  passedChecks: number;
}
