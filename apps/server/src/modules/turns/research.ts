import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ThreadRecord } from "../../db.js";
import { isGitRepoWithHead } from "../../git.js";
import { ensureRunOutputsDir } from "../../outputs.js";
import { applyResearchDecisionsToLedger, buildDecisionCardsPrompt, populateFallbackLedgerRows,
  topRecommendationsForDecision } from "../../research/decisions.js";
import { ResearchDrop } from "../../research/drop.js";
import { LIBRARY } from "../../research/library.js";
import { publishResearchDecisionPr, publishResearchDocsPr } from "../../research/pr.js";
import { handleResearchReply } from "../../research/reply.js";
import { type ResearchEvent, ResearchService } from "../../research/service.js";
import type { ResearchRunRecord } from "../../research/store.js";
import type { TurnEngine } from "./types.js";

/** Deep Research inside a thread: the run, its landing, the decision cards and the docs PR (ADR 0044). */
export function createResearchTurns(t: TurnEngine): Pick<TurnEngine, "researchService" | "startResearchDecisionTurn" | "waitThenStartResearchDecisionTurn" | "onResearchDecisionAnswered" | "onResearchReply"> {
  const { deps, hubDir, db, workspaces, expectedGithubUser, notifications, runs } = t;
  const researchService: ResearchService | undefined =
    deps.research && t.grokDropPoller
      ? new ResearchService({
          store: db.researchRuns,
          drop: new ResearchDrop({
            files: t.grokDropPoller,
            webhookUrl: deps.research.webhookUrl,
            webhookSecret: deps.research.webhookSecret,
            webhookAuthHeader: deps.research.webhookAuthHeader,
            fetch: deps.research.fetch,
            now: deps.research.now
          }),
          stagingDir: deps.research.stagingDir ?? path.join(hubDir, ".hub", "research"),
          repoFor: (workspaceId) => {
            const ws = workspaces.getWorkspace(workspaceId);
            return ws && ws.kind === "repo" ? { root: ws.path, name: ws.name } : null;
          },
          buildBrief:
            deps.research.buildBrief ??
            (async (repoRoot) => {
              const script = pathToFileURL(path.join(hubDir, "ops", "research", "research.mjs")).href;
              const mod = (await import(script)) as { buildBrief: (root: string) => string };
              return mod.buildBrief(repoRoot);
            }),
          onChange: (run, event) => announceResearch(run, event),
          now: deps.research.now,
          tickMs: deps.research.tickMs,
          collectFirstMs: deps.research.collectFirstMs,
          collectEveryMs: deps.research.collectEveryMs,
          startTimeoutMs: deps.research.startTimeoutMs,
          timeoutMs: deps.research.timeoutMs,
          log: deps.research.log
        })
      : undefined;

  // A restart drops the in-memory wait for a busy thread (waitThenStartResearchDecisionTurn):
  // pick up the last week's landed reports that still have no decision cards and no docs PR.
  if (researchService && deps.research?.autoDecisionTurn !== false) {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    for (const stranded of db.researchRuns.listLandedWithoutDecision(since)) {
      waitThenStartResearchDecisionTurn(stranded.id, Date.now());
    }
  }

  function announceResearch(run: ResearchRunRecord, event: ResearchEvent) {
    if (!run.threadId || !db.getThread(run.threadId)) return;
    const text: Record<ResearchEvent, string> = {
      sent: `Deep Research sent to the Gemini Grok Bot: ${run.title} (${run.depth}).`,
      researching: `Deep Research started${run.planSeen ? " with its plan saved" : ""}: ${run.title}.`,
      ready: `Deep Research report ready: ${run.title}. Filed as \`${run.folder ?? "?"}\` with ${run.claimsCount ?? 0} claims${run.claimsError ? ` (${run.claimsError})` : ""}; it waits for its docs PR.`,
      failed: `Deep Research failed: ${run.title}. ${run.error ?? ""}`.trim()
    };
    const msg = db.addMessage({
      threadId: run.threadId,
      role: "system",
      agent: "hub",
      content: text[event],
      metadata: { researchRun: run.id, researchEvent: event, researchStatus: run.status }
    });
    if (event === "ready") {
      void onResearchReady(run, msg.id).catch((err: unknown) => {
        console.warn("[research] landing failed:", err instanceof Error ? err.message : err);
      });
    }
  }

  async function publishDocsPrForRun(current: ResearchRunRecord, readmeMarkdown?: string | null) {
    if (!researchService || deps.research?.autoPr === false) return;
    if (!current.stagedPath || current.prStatus) return;
    const ws = workspaces.getWorkspace(current.workspaceId);
    if (!ws || ws.kind !== "repo" || !(await isGitRepoWithHead(ws.path))) return;
    try {
      const pr = await publishResearchDocsPr({
        repoRoot: ws.path,
        stagedDir: current.stagedPath,
        run: current,
        worktreeParentDir: path.join(deps.research?.stagingDir ?? path.join(hubDir, ".hub", "research"), current.id),
        expectedGithubUser,
        readmeMarkdown,
        areas: researchService.areasFor(current.workspaceId),
        runCmd: deps.research?.runPrCmd ?? deps.prRunner
      });
      researchService.updateMeta(current.id, {
        prBranch: pr.branch,
        prNumber: pr.prNumber,
        prUrl: pr.prUrl,
        prStatus: pr.status,
        prError: null
      });
    } catch (err) {
      researchService.updateMeta(current.id, {
        prStatus: "failed",
        prError: err instanceof Error ? err.message : String(err)
      });
    }
  }

  async function onResearchReady(run: ResearchRunRecord, readyMessageId: string) {
    if (!researchService || !run.threadId) return;
    let latest = researchService.get(run.id) ?? run;

    // 1. Output card (saved once per run; opens in the hub's ArtifactViewer / preview modal).
    if (!latest.outputId && latest.stagedPath) {
      try {
        const reportPath = path.join(latest.stagedPath, "report.md");
        const rawReport = await fs.readFile(reportPath, "utf8");
        const outputRunId = `research-${latest.id}`;
        const outDir = await ensureRunOutputsDir(hubDir, outputRunId);
        const filename = `${latest.folder ?? latest.id}.md`;
        const previewMarkdown = rawReport.replace(
          /\]\(assets\/([A-Za-z0-9_][A-Za-z0-9_.-]*)\)/g,
          `](/api/research/runs/${encodeURIComponent(latest.id)}/assets/$1)`
        );
        await fs.writeFile(path.join(outDir, filename), previewMarkdown, "utf8");
        const strippedBody = rawReport.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n+/, "").trim();
        const previewText = strippedBody.length > 400 ? `${strippedBody.slice(0, 397)}...` : strippedBody;
        const output = db.addRunOutput({
          runId: outputRunId,
          workspaceId: latest.workspaceId,
          threadId: latest.threadId,
          messageId: readyMessageId,
          agent: "hub",
          kind: "report",
          title: latest.title,
          filename,
          relPath: filename,
          mimeType: "text/markdown; charset=utf-8",
          sizeBytes: Buffer.byteLength(previewMarkdown, "utf8"),
          previewText
        });
        latest = researchService.updateMeta(latest.id, { outputId: output.id }) ?? latest;
      } catch (err) {
        console.warn("[research] output card creation failed:", err instanceof Error ? err.message : err);
      }
    }

    // 2. ntfy push notification (ADR 0044 & ADR 0039).
    void notifications.notifyResearchReady({
      threadId: latest.threadId!,
      title: latest.title,
      claimsCount: latest.claimsCount ?? 0,
      claimsError: latest.claimsError
    });

    // 3. Automatic decision-cards turn (Adopt / Park / Reject) + docs-only PR.
    if (deps.research?.autoDecisionTurn !== false) {
      const outcome = await startResearchDecisionTurn(latest.id);
      if (outcome === "started") return;
      if (outcome === "busy") {
        waitThenStartResearchDecisionTurn(latest.id, Date.now());
        return;
      }
    }
    await publishDocsPrForRun(researchService.get(latest.id) ?? latest, null);
  }

  /**
   * The decision-cards turn for a landed report. "busy": someone is working in the thread
   * right now (the 2026-12-11 run landed during a Claude turn and lost its cards).
   */
  async function startResearchDecisionTurn(runId: string): Promise<"started" | "busy" | "skipped"> {
    const latest = researchService?.get(runId);
    if (!researchService || !latest?.threadId || latest.decisionMessageId || !latest.stagedPath) return "skipped";
    const thread = db.getThread(latest.threadId);
    if (!thread) return "skipped";
    if (runs.isThreadBusy(thread.id)) return "busy";
    const ws = workspaces.getWorkspace(latest.workspaceId);
    const agentId: "claude" | "antigravity" =
      latest.sentBy === "claude" || latest.sentBy === "antigravity"
        ? latest.sentBy
        : thread.activeAgent === "claude" || thread.activeAgent === "antigravity"
          ? thread.activeAgent
          : "claude";
    const needsRepoReadme =
      ws?.kind === "repo" && !fsSync.existsSync(path.join(ws.path, LIBRARY, "README.md"));
    const topRecs = topRecommendationsForDecision(latest.stagedPath);
    const prompt = buildDecisionCardsPrompt({
      run: latest,
      stagedDir: latest.stagedPath,
      needsRepoReadme,
      repoName: ws?.name ?? "this repository",
      topRecs
    });
    const started = await t.dispatchBatonToCodingAgent({
      thread,
      agentId,
      fromSpeaker: "hub",
      replyText: "",
      note: "Deep Research report ready for decision cards",
      promptOverride: prompt,
      bypassBatonBudget: true,
      skipBatonChaining: true,
      extraMessageMetadata: { researchDecisionFor: latest.id },
      onFinalized: async (res) => {
        const current = researchService.get(latest.id) ?? latest;
        if (res.ledgerRowsMarkdown && current.claimsError && current.stagedPath) {
          try {
            const ledgerFile = path.join(current.stagedPath, "ledger.md");
            const oldLedger = await fs.readFile(ledgerFile, "utf8");
            const updatedLedger = populateFallbackLedgerRows(oldLedger, res.ledgerRowsMarkdown);
            if (updatedLedger !== oldLedger) {
              await fs.writeFile(ledgerFile, updatedLedger, "utf8");
            }
          } catch {
            // Keep the staged fallback ledger as-is if updating fails.
          }
        }
        if (res.messageId) {
          researchService.updateMeta(latest.id, { decisionMessageId: res.messageId });
        }
        await publishDocsPrForRun(researchService.get(latest.id) ?? current, res.readmeMarkdown);
      }
    });
    if (started) return "started";
    return runs.isThreadBusy(thread.id) ? "busy" : "skipped";
  }

  /** Retries the decision turn until the thread is free; gives up (PR without cards) after the wait. */
  function waitThenStartResearchDecisionTurn(runId: string, since: number) {
    const retryMs = deps.research?.decisionRetryMs ?? 30_000;
    const waitMs = deps.research?.decisionWaitMs ?? 60 * 60_000;
    const timer = setTimeout(() => {
      void (async () => {
        const outcome = await startResearchDecisionTurn(runId).catch(() => "skipped" as const);
        if (outcome === "started") return;
        if (outcome === "busy" && Date.now() - since < waitMs) {
          waitThenStartResearchDecisionTurn(runId, since);
          return;
        }
        const current = researchService?.get(runId);
        if (current) await publishDocsPrForRun(current, null);
      })();
    }, retryMs);
    timer.unref?.();
  }

  async function onResearchDecisionAnswered(opts: Parameters<TurnEngine["onResearchDecisionAnswered"]>[0]) {
    if (!researchService) return;
    const run = db.researchRuns.findByDecisionMessageId(opts.messageId);
    if (!run) return;

    const stagedLedger = run.stagedPath ? path.join(run.stagedPath, "ledger.md") : null;
    const repoLedger =
      opts.workspace.kind === "repo" && run.folder
        ? path.join(opts.workspace.path, LIBRARY, run.folder, "ledger.md")
        : null;
    let ledgerText: string | null = null;
    if (stagedLedger && fsSync.existsSync(stagedLedger)) {
      ledgerText = await fs.readFile(stagedLedger, "utf8");
    } else if (repoLedger && fsSync.existsSync(repoLedger)) {
      ledgerText = await fs.readFile(repoLedger, "utf8");
    }
    if (!ledgerText) return;

    const { updatedText, changedIds } = applyResearchDecisionsToLedger(ledgerText, {
      questions: opts.questions,
      answers: opts.answers,
      date: new Date().toISOString().slice(0, 10)
    });
    if (changedIds.length === 0) return;

    if (stagedLedger && fsSync.existsSync(stagedLedger)) {
      await fs.writeFile(stagedLedger, updatedText, "utf8");
    }

    if (
      deps.research?.autoPr !== false &&
      opts.workspace.kind === "repo" &&
      run.folder &&
      (await isGitRepoWithHead(opts.workspace.path))
    ) {
      try {
        const pr = await publishResearchDecisionPr({
          repoRoot: opts.workspace.path,
          run,
          updatedLedgerText: updatedText,
          worktreeParentDir: path.join(deps.research?.stagingDir ?? path.join(hubDir, ".hub", "research"), run.id),
          expectedGithubUser,
          runCmd: deps.research?.runPrCmd ?? deps.prRunner
        });
        researchService.updateMeta(run.id, {
          prBranch: pr.branch,
          prNumber: pr.prNumber,
          prUrl: pr.prUrl,
          prStatus: pr.status,
          prError: null
        });
        if (opts.thread) {
          db.addMessage({
            threadId: opts.thread.id,
            role: "system",
            agent: "hub",
            content: `Updated ${changedIds.length} ledger row${changedIds.length === 1 ? "" : "s"} (${changedIds.join(", ")}) for \`${run.folder}\`${pr.prNumber ? ` in PR #${pr.prNumber}` : ""}.`,
            metadata: { researchDecisionPr: pr.prNumber, researchRunId: run.id }
          });
        }
      } catch (err) {
        researchService.updateMeta(run.id, {
          prError: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }

  async function onResearchReply(
    thread: ThreadRecord,
    messageId: string,
    agent: "claude" | "antigravity",
    text: string
  ) {
    if (!researchService) return;
    await handleResearchReply({
      service: researchService,
      text,
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      messageId,
      agent,
      messages: db.listMessages(thread.id),
      addNotice: (content, metadata) => {
        db.addMessage({ threadId: thread.id, role: "system", agent: "hub", content, metadata });
      },
      requestRepair: async (prompt) => {
        const current = db.getThread(thread.id) ?? thread;
        await t.dispatchBatonToCodingAgent({
          thread: current,
          agentId: agent,
          fromSpeaker: "hub",
          replyText: text,
          note: null,
          promptOverride: prompt
        });
      }
    });
  }
  return { researchService, startResearchDecisionTurn, waitThenStartResearchDecisionTurn, onResearchDecisionAnswered,
  onResearchReply };
}
