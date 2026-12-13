import { createHash } from "node:crypto";
import type { AttachmentBlobSummary } from "@luka-ai-hub/core";
import type { AttachmentScope, AttachmentStorage } from "./storage.js";

/** A limit can be hit because the Mac was busy, so such an answer is only kept this long. */
const RETRY_AFTER_MS = 5 * 60_000;

/** Names one result: the same file, converter version and choices always give the same key. */
export const derivativeKey = (...parts: unknown[]): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

/**
 * Makes something from a file once and keeps it next to the file (ADR 0064 decisions 10 and 11).
 * Two readers at the same time share one run, and a failure that may pass is not kept for good.
 */
export class DerivedCache<T> {
  private readonly recent = new Map<string, { until: number; value: T }>();
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(
    private readonly storage: AttachmentStorage,
    private readonly opts: { version: string; now: () => number; passes: (value: T) => boolean }
  ) {}

  get(blob: AttachmentBlobSummary, key: string, scope: AttachmentScope | undefined, make: () => Promise<T>): Promise<T> {
    const id = `${blob.id}:${key}`;
    const recent = this.recent.get(id);
    if (recent && recent.until > this.opts.now()) return Promise.resolve(recent.value);
    const ongoing = this.inFlight.get(id);
    if (ongoing) return ongoing;
    const work = this.loadOrMake(blob, key, id, scope, make).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, work);
    return work;
  }

  private async loadOrMake(
    blob: AttachmentBlobSummary,
    key: string,
    id: string,
    scope: AttachmentScope | undefined,
    make: () => Promise<T>
  ): Promise<T> {
    const { version, now, passes } = this.opts;
    const kept = await this.storage.readDerivative(blob.id, version, key, scope);
    if (kept) {
      try {
        return JSON.parse(kept.toString("utf8")) as T;
      } catch {
        // A damaged copy is made again and replaced.
      }
    }
    const value = await make();
    if (passes(value)) {
      if (this.recent.size > 100) this.recent.clear();
      this.recent.set(id, { until: now() + RETRY_AFTER_MS, value });
    } else {
      await this.storage.writeDerivative(blob.id, version, key, Buffer.from(JSON.stringify(value)), scope);
    }
    return value;
  }
}
