import type { DatabaseSync } from "node:sqlite";
import {
  ATTACHMENT_ENGINE_IDS,
  defaultUnverifiedCapability,
  evaluateCapabilityRecord,
  isAttachmentEngineId,
  type AgentAttachmentCapabilityRecord,
  type AttachmentEngineId,
  type CapabilityTargetIdentity
} from "@luka-ai-hub/core";
import type { ExecutionMode } from "@luka-ai-hub/core";

/**
 * Persists per-engine attachment & vision capability probe results (ADR 0064).
 * Additive schema only; safe when `HUB_ATTACHMENTS_TEST_ONLY` is off or rolled back.
 */
export const ATTACHMENT_CAPABILITIES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS attachment_capabilities (
    agent TEXT NOT NULL,
    execution_mode TEXT NOT NULL CHECK(execution_mode IN ('ask', 'edit')),
    cli_version TEXT NOT NULL,
    model TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('live_probe', 'offline_fixture', 'none')),
    probe_schema_version INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    probed_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (agent, execution_mode)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS attachment_capability_models (
    agent TEXT NOT NULL,
    execution_mode TEXT NOT NULL CHECK(execution_mode IN ('ask', 'edit')),
    model TEXT NOT NULL,
    cli_version TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('live_probe', 'offline_fixture', 'none')),
    probe_schema_version INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    probed_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (agent, execution_mode, model)
  ) STRICT;
`;

export class AttachmentCapabilityStore {
  constructor(private readonly db: DatabaseSync) {}

  save(record: AgentAttachmentCapabilityRecord, updatedAt = new Date().toISOString()): void {
    const serialized = JSON.stringify(record);
    this.db
      .prepare(
        `INSERT INTO attachment_capabilities (
           agent, execution_mode, cli_version, model, source, probe_schema_version, payload_json, probed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent, execution_mode) DO UPDATE SET
           cli_version = excluded.cli_version,
           model = excluded.model,
           source = excluded.source,
           probe_schema_version = excluded.probe_schema_version,
           payload_json = excluded.payload_json,
           probed_at = excluded.probed_at,
           updated_at = excluded.updated_at`
      )
      .run(
        record.agent,
        record.executionMode,
        record.cliVersion,
        record.model,
        record.source,
        record.probeSchemaVersion,
        serialized,
        record.probedAt,
        updatedAt
      );
    this.db
      .prepare(
        `INSERT INTO attachment_capability_models (
           agent, execution_mode, model, cli_version, source, probe_schema_version, payload_json, probed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent, execution_mode, model) DO UPDATE SET
           cli_version = excluded.cli_version,
           source = excluded.source,
           probe_schema_version = excluded.probe_schema_version,
           payload_json = excluded.payload_json,
           probed_at = excluded.probed_at,
           updated_at = excluded.updated_at`
      )
      .run(
        record.agent,
        record.executionMode,
        record.model,
        record.cliVersion,
        record.source,
        record.probeSchemaVersion,
        serialized,
        record.probedAt,
        updatedAt
      );
  }

  private parseRecord(raw: string | undefined): AgentAttachmentCapabilityRecord | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<AgentAttachmentCapabilityRecord>;
      if (
        !parsed ||
        !isAttachmentEngineId(parsed.agent) ||
        typeof parsed.cliVersion !== "string" ||
        typeof parsed.model !== "string" ||
        (parsed.executionMode !== "ask" && parsed.executionMode !== "edit")
      ) {
        return null;
      }
      return parsed as AgentAttachmentCapabilityRecord;
    } catch {
      return null;
    }
  }

  get(agent: AttachmentEngineId, executionMode: ExecutionMode): AgentAttachmentCapabilityRecord | null {
    const row = this.db
      .prepare(`SELECT payload_json FROM attachment_capabilities WHERE agent = ? AND execution_mode = ?`)
      .get(agent, executionMode) as { payload_json?: string } | undefined;
    return this.parseRecord(row?.payload_json);
  }

  getForModel(
    agent: AttachmentEngineId,
    executionMode: ExecutionMode,
    model: string
  ): AgentAttachmentCapabilityRecord | null {
    const target = model.trim();
    if (!target) return this.get(agent, executionMode);

    const exact = this.db
      .prepare(
        `SELECT payload_json FROM attachment_capability_models WHERE agent = ? AND execution_mode = ? AND model = ?`
      )
      .get(agent, executionMode, target) as { payload_json?: string } | undefined;
    const exactParsed = this.parseRecord(exact?.payload_json);
    if (exactParsed) return exactParsed;

    const rows = this.db
      .prepare(
        `SELECT payload_json FROM attachment_capability_models WHERE agent = ? AND execution_mode = ? ORDER BY updated_at DESC`
      )
      .all(agent, executionMode) as Array<{ payload_json?: string }>;
    const parsedRows: AgentAttachmentCapabilityRecord[] = [];
    for (const row of rows) {
      const parsed = this.parseRecord(row.payload_json);
      if (!parsed) continue;
      if (parsed.model === target || parsed.modelAliases?.includes(target)) return parsed;
      parsedRows.push(parsed);
    }

    const legacy = this.get(agent, executionMode);
    if (legacy && (legacy.model === target || legacy.modelAliases?.includes(target))) {
      return legacy;
    }
    return parsedRows[0] ?? legacy;
  }

  list(): AgentAttachmentCapabilityRecord[] {
    const rows = this.db
      .prepare(`SELECT payload_json FROM attachment_capabilities ORDER BY agent ASC, execution_mode ASC`)
      .all() as Array<{ payload_json?: string }>;
    const out: AgentAttachmentCapabilityRecord[] = [];
    for (const row of rows) {
      const parsed = this.parseRecord(row.payload_json);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  getEffective(
    current: CapabilityTargetIdentity
  ): AgentAttachmentCapabilityRecord {
    const stored = this.getForModel(current.agent, current.executionMode, current.model);
    return evaluateCapabilityRecord(stored, current);
  }

  listEffectiveForMode(
    executionMode: ExecutionMode,
    identities?: Partial<Record<AttachmentEngineId, { cliVersion?: string; model?: string }>>
  ): AgentAttachmentCapabilityRecord[] {
    return ATTACHMENT_ENGINE_IDS.map((agent) => {
      const targetModel = identities?.[agent]?.model?.trim();
      const stored = targetModel
        ? this.getForModel(agent, executionMode, targetModel)
        : this.get(agent, executionMode);
      if (!stored) {
        return defaultUnverifiedCapability(agent, {
          executionMode,
          cliVersion: identities?.[agent]?.cliVersion,
          model: targetModel
        });
      }
      return evaluateCapabilityRecord(stored, {
        agent,
        executionMode,
        cliVersion: identities?.[agent]?.cliVersion ?? stored.cliVersion,
        model: targetModel ?? stored.model
      });
    });
  }

  clear(agent?: AttachmentEngineId): void {
    if (agent) {
      this.db.prepare(`DELETE FROM attachment_capabilities WHERE agent = ?`).run(agent);
      this.db.prepare(`DELETE FROM attachment_capability_models WHERE agent = ?`).run(agent);
    } else {
      this.db.prepare(`DELETE FROM attachment_capabilities`).run();
      this.db.prepare(`DELETE FROM attachment_capability_models`).run();
    }
  }
}
