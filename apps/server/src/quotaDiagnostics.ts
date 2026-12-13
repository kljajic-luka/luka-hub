import type { DatabaseSync } from "node:sqlite";

// Only these codes cross the subprocess boundary. Never include a terminal frame,
// provider exception, command, prompt or account identifier in the response.
const reasons = {
  trust: "Claude needs folder trust",
  ready: "Claude did not reach the prompt",
  menu: "Claude did not offer /usage",
  loading: "Claude usage timed out",
  fresh: "Claude usage did not finish refreshing",
  unavailable: "Claude could not load usage",
  format: "Could not read both windows from Claude /usage",
  time: "Claude reset time unclear",
  identity: "Could not verify the personal Claude subscription. Check sign-in.",
  changed: "Claude account changed during the check. Verify your personal sign-in.",
  newer: "Newer Claude activity detected. Refresh usage again.",
  credits: "Claude /usage did not confirm usage credits are off."
};

export class UsageReadError extends Error {
  constructor(readonly code: keyof typeof reasons) { super(reasons[code]); }
}

export function readerFailure(stderr: string) {
  const code = stderr.trim();
  return new UsageReadError(Object.hasOwn(reasons, code) ? code as keyof typeof reasons : "unavailable");
}

export class QuotaHistory {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS quota_kickoff_history (
      id INTEGER PRIMARY KEY, scope TEXT NOT NULL, at INTEGER NOT NULL, boundary INTEGER NOT NULL,
      event TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS quota_history_scope ON quota_kickoff_history(scope, id)`);
  }

  add(scope: string, boundary: number, event: string) {
    try {
      this.db.prepare("INSERT INTO quota_kickoff_history(scope,at,boundary,event) VALUES(?,?,?,?)")
        .run(scope, Date.now(), boundary, event);
      this.db.prepare(`DELETE FROM quota_kickoff_history WHERE scope=? AND id <= (
        SELECT id FROM quota_kickoff_history WHERE scope=? ORDER BY id DESC LIMIT 1 OFFSET 32)`)
        .run(scope, scope);
    } catch {
      // Diagnostics must never interrupt a claimed check or a send.
      console.warn("Quota check history unavailable");
    }
  }

  recent(scope: string) {
    return (this.db.prepare("SELECT at, event FROM quota_kickoff_history WHERE scope=? ORDER BY id DESC LIMIT 8")
      .all(scope) as { at: number; event: string }[]).map(({ at, event }) => ({ at: new Date(at).toISOString(), event }));
  }
}
