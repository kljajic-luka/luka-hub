import type {
  AdrInput,
  AdrResult,
  IdeaEntry,
  IdeaInput,
  SessionSummary
} from "../types.js";
import type { ContextStore } from "./contextStore.js";

export class NotImplementedError extends Error {
  readonly mcpEndpoint = "https://mcp.notion.com/mcp";

  constructor(method: string) {
    super(
      `NotionStore.${method} is not implemented. Use RepoHubStore as default, or connect the official Notion MCP (${"https://mcp.notion.com/mcp"}). See docs/adr/0002-notion-store.md.`
    );
    this.name = "NotImplementedError";
  }
}

/**
 * Stub ContextStore for future Notion sync via the official Notion MCP
 * (https://mcp.notion.com/mcp). See docs/adr/0002-notion-store.md.
 */
export class NotionStore implements ContextStore {
  readRules(): Promise<string> {
    return Promise.reject(new NotImplementedError("readRules"));
  }
  readState(): Promise<string> {
    return Promise.reject(new NotImplementedError("readState"));
  }
  writeState(_summary: SessionSummary): Promise<string> {
    return Promise.reject(new NotImplementedError("writeState"));
  }
  appendIdea(_idea: IdeaInput): Promise<{ path: string; filename: string }> {
    return Promise.reject(new NotImplementedError("appendIdea"));
  }
  listIdeas(): Promise<IdeaEntry[]> {
    return Promise.reject(new NotImplementedError("listIdeas"));
  }
  addAdr(_adr: AdrInput): Promise<AdrResult> {
    return Promise.reject(new NotImplementedError("addAdr"));
  }
  buildContextBundle(_maxChars?: number): Promise<string> {
    return Promise.reject(new NotImplementedError("buildContextBundle"));
  }
}
