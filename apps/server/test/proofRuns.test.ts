import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { CHECK, boot, confirm, edit, exists, folder, git, held, proof, proven, script, settled, thread, turn, until } from "./proofHub.js";

describe("what else is never Proven", { timeout: 90_000 }, () => {
  it("a run that is too slow or that he stops", async () => {
    const hub = await boot({ verify: script("if [ -e ignored/slow ]; then sleep 30; fi"), deps: { proof: { timeoutMs: 1_200 } } });
    const id = await proven(hub);
    await fs.mkdir(path.join(folder(hub, id), "ignored"));
    await fs.writeFile(path.join(folder(hub, id), "ignored", "slow"), "");
    await hub.call(`/api/threads/${id}/proof/run`, {});
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", run: { outcome: "timeout" } });
    await hub.call(`/api/threads/${id}/proof/run`, {});
    await until("the run", async () => (await proof(hub, id)).run?.outcome === "running");
    expect(await hub.call(`/api/threads/${id}/proof/stop`, {})).toMatchObject({ state: "unchecked", run: { outcome: "stopped" } });
  });

  it("a slow red check keeps its result, because each try has its own time", async () => {
    const hub = await boot({ verify: script("sleep 1.5", "echo FAIL the test", "exit 1"), deps: { proof: { timeoutMs: 2_600 } } });
    const id = await proven(hub);
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { outcome: "failed", attempts: 2, failure: expect.stringContaining("FAIL the test") } });
    expect((await proof(hub, id)).check.durationMs).toBeGreaterThan(1_400);
  });

  it("a check that changes the code itself, which is named", async () => {
    const hub = await boot({ verify: script("echo '// formatted' >> b.ts") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    const view = await settled(hub, id);
    expect(view.run).toMatchObject({ outcome: "void", touched: ["b.ts"] });
    expect(view.run.reason).toContain("b.ts");
    // It happened in the hub's copy. His own files are as the turn left them.
    expect(git(folder(hub, id), "status", "--short").trim()).toBe("M a.ts");
  });

  it("code the hub refuses to read, and a folder that is gone", async () => {
    const hub = await boot();
    const id = await proven(hub);
    git(hub.repo, "config", "filter.x.clean", "cat");
    expect(await proof(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/could not read/i) });
    git(hub.repo, "config", "--unset", "filter.x.clean");
    expect((await proof(hub, id)).state).toBe("proven");
    await fs.rm(folder(hub, id), { recursive: true });
    expect(await proof(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/folder is gone/i) });
    await expect(hub.call(`/api/threads/${id}/proof/run`, {})).rejects.toMatchObject({ status: 409 });
    expect(await exists(folder(hub, id))).toBe(false);
  });

  it("another command than the one he confirmed", async () => {
    const hub = await boot({ files: { "scripts/check.sh": script("exit 0") }, verify: script("exit 1") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    expect((await proof(hub, id)).suggestions.map((s: { command: string }) => s.command)).toEqual([CHECK, "bash scripts/check.sh"]);
    expect((await confirm(hub, id)).state).toBe("failed");
    // A green run of something else changes nothing until he says it is the check now.
    await hub.call(`/api/threads/${id}/proof/run`, { command: "bash scripts/check.sh" });
    const view = await settled(hub, id);
    expect(view).toMatchObject({ state: "recheck", check: { command: CHECK }, run: { outcome: "passed", command: "bash scripts/check.sh", confirmable: true } });
    expect((await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).state).toBe("proven");
  });
});

describe("closer to a false Proven", { timeout: 90_000 }, () => {
  it("the same script with something behind it that hides a red exit", async () => {
    // Both commands are made of the same files, so only their text tells them apart.
    const hub = await boot({ verify: script("exit 1") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    expect((await confirm(hub, id)).state).toBe("failed");
    await hub.call(`/api/threads/${id}/proof/run`, { command: `${CHECK} || true` });
    expect(await settled(hub, id)).toMatchObject({ state: "recheck", check: { command: CHECK }, run: { outcome: "passed" } });
  });

  it("a check script that Git ignores, changed after the run", async () => {
    const command = "bash ignored/check.sh";
    const hub = await boot({ verify: null });
    const id = await thread(hub);
    await turn(hub, id, async (req) => {
      await fs.mkdir(path.join(req.cwd!, "ignored"));
      await fs.writeFile(path.join(req.cwd!, "ignored", "check.sh"), script("exit 0"));
      await fs.writeFile(path.join(req.cwd!, "a.ts"), "2\n");
    });
    expect((await confirm(hub, id, command)).state).toBe("proven");
    // No capture sees this file, but the check is made of it.
    await fs.writeFile(path.join(folder(hub, id), "ignored", "check.sh"), script("exit 1"));
    expect(await proof(hub, id)).toMatchObject({ state: "recheck", checkChanged: ["ignored/check.sh"] });
  });

  it("while an agent works on the code, also before its first edit", async () => {
    const hub = await boot();
    const id = await proven(hub);
    expect((await proof(hub, id)).state).toBe("proven");
    let seen: { state: string } | undefined;
    await turn(hub, id, async () => { seen = await proof(hub, id); });
    expect(seen).toMatchObject({ state: "recheck", reason: expect.stringMatching(/agent is working/i) });
    expect((await settled(hub, id)).state).toBe("proven");
  });

  it("a run that ends after another hub took over", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "proof-db-"));
    const file = path.join(dir, "hub.db");
    const old = new HubDatabase(file);
    old.upsertWorkspace({ id: "w", name: "w", path: dir, kind: "repo", defaultAgent: "claude" });
    const threadId = old.createThread({ workspaceId: "w", title: "t" }).id;
    old.proofs.start({ id: "r", threadId, workspaceId: "w", trigger: "turn", command: CHECK, code: "c", files: {} });
    const next = new HubDatabase(file);
    expect(next.proofs.get("r")).toMatchObject({ outcome: "interrupted", code: null });
    old.proofs.finish("r", { outcome: "passed", reason: null, exitCode: 0, attempts: 1, touched: [], failure: "", log: "", durationMs: 1 });
    expect(next.proofs.latest(threadId)).toMatchObject({ outcome: "interrupted", code: null, exitCode: null });
    old.close();
    next.close();
    await fs.rm(dir, { recursive: true });
  });
});

describe("running it", { timeout: 90_000 }, () => {
  it("a thread whose agent works again does not hold up another thread's check", async () => {
    const gate = await held();
    const hub = await boot({ verify: script(...gate.lines) });
    const [one, two, first] = [await thread(hub), await thread(hub), await thread(hub)];
    for (const id of [one, two, first]) await turn(hub, id, edit("a.ts", `${id}\n`));
    const run = (id: string) => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    await gate.startedBy(() => run(first));
    await run(one);
    await run(two);
    // Its folder was free when it got in line, and is not when its turn comes.
    let finish: (() => void) | undefined;
    const working = turn(hub, one, () => new Promise<void>((resolve) => { finish = resolve; }));
    await until("the turn to start", async () => finish !== undefined);
    await gate.release();
    expect((await settled(hub, two)).run.outcome).toBe("passed");
    expect((await proof(hub, one)).state).toBe("checking");
    finish!();
    await working;
    expect((await settled(hub, one)).run.outcome).toBe("passed");
  });

  it("tells every open page of the project when a run moves or a check is confirmed", async () => {
    const gate = await held();
    const hub = await boot({ verify: script(...gate.lines) });
    await gate.release();
    const [one, two] = [await thread(hub), await proven(hub)];
    await turn(hub, one, edit("a.ts", "export const a = 3;\n"));
    await settled(hub, one);
    await gate.close();
    const stop = new AbortController();
    const res = await fetch(`${hub.url}/api/git/changes/stream?threadId=${one}`, { signal: stop.signal });
    const reader = res.body!.getReader();
    let text = "";
    const newest = () => [...text.matchAll(/"proof":"([^"]+)"/g)].at(-1)?.[1];
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        text += new TextDecoder().decode(value);
      }
    })().catch(() => undefined);
    const heard = async (after?: string) => until("a new mark", async () => newest() !== after && newest() === (await proof(hub, one)).mark && newest());
    const first = await heard();
    // Another device runs it again, and another thread confirms another check.
    await gate.startedBy(() => hub.call(`/api/threads/${one}/proof/run`, {}));
    const during = await heard(first);
    await gate.release();
    await settled(hub, one);
    const second = await heard(during);
    await confirm(hub, two, "true");
    const third = await heard(second);
    expect((await proof(hub, one)).state).toBe("recheck");
    const n = (mark: unknown) => Number(String(mark).split(":")[1]);
    expect([n(during) > n(first), n(second) > n(during), n(third) > n(second)]).toEqual([true, true, true]);
    stop.abort();
  });

  it("can be ended after its thread is gone", async () => {
    const gate = await held();
    const hub = await boot({ verify: script(...gate.lines) });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "2\n"));
    await gate.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK }));
    await fetch(`${hub.url}/api/workspaces/app`, { method: "DELETE" });
    expect(hub.proof.job(id)).toBeDefined();
    await hub.call(`/api/threads/${id}/proof/stop`, {}).catch(() => undefined);
    expect(hub.proof.job(id)).toBeUndefined();
  });

  it("runs by itself after a turn that changed the code, and not after one that did not", async () => {
    const hub = await boot({ verify: script('echo run >> "$(git rev-parse --git-common-dir)/runs"') });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "2\n"));
    // No confirmed check yet: nothing runs by itself.
    expect((await settled(hub, id)).run).toBeNull();
    await confirm(hub, id);
    const runs = async () => (await fs.readFile(path.join(hub.repo, ".git", "runs"), "utf8")).trim().split("\n").length;
    expect(await runs()).toBe(1);
    await turn(hub, id, edit("a.ts", "3\n"));
    expect((await settled(hub, id)).state).toBe("proven");
    expect(await runs()).toBe(2);
    await turn(hub, id);
    expect((await settled(hub, id)).state).toBe("proven");
    expect(await runs()).toBe(2);
    // A thread that only talked has nothing to prove.
    const quiet = await thread(hub);
    await turn(hub, quiet);
    expect(await settled(hub, quiet)).toMatchObject({ state: "none", run: null });
  });

  it("a flaky check is Proven and says it needed a second try", async () => {
    // Each try starts from the same files, so what differs lies outside the project.
    let once = "";
    const hub = await boot({ verify: script('once="$(cat once.txt)"', `if [ -e "$once" ]; then rm "$once"; echo 'flaky'; exit 1; fi`), files: { "once.txt": "nothing\n" } });
    const id = await proven(hub);
    once = path.join(hub.base, "once");
    await fs.writeFile(once, "");
    await turn(hub, id, edit("once.txt", `${once}\n`));
    expect(await settled(hub, id)).toMatchObject({ state: "proven", run: { outcome: "passed", attempts: 2 } });
  });

  it("a check that took long waits for his tap", async () => {
    const hub = await boot({ verify: script("sleep 0.6"), deps: { proof: { longMs: 300 } } });
    const id = await proven(hub);
    await turn(hub, id, edit("a.ts", "3\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "recheck", waits: true });
    await hub.call(`/api/threads/${id}/proof/run`, {});
    expect(await settled(hub, id)).toMatchObject({ state: "proven", waits: false });
  });

  it("runs one check at a time on the Mac", async () => {
    const hub = await boot({ verify: script('log="$(git rev-parse --git-common-dir)/order"', 'echo start >> "$log"', "sleep 0.5", 'echo end >> "$log"') });
    const ids = [await thread(hub), await thread(hub)];
    for (const id of ids) await turn(hub, id, edit("a.ts", "2\n"));
    await Promise.all(ids.map((id) => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK })));
    for (const id of ids) expect((await settled(hub, id)).run.outcome).toBe("passed");
    expect((await fs.readFile(path.join(hub.repo, ".git", "order"), "utf8")).trim().split("\n")).toEqual(["start", "end", "start", "end"]);
  });

  it("asks before a risky command and refuses one that needs a terminal", async () => {
    const hub = await boot();
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "2\n"));
    const url = `/api/threads/${id}/proof/run`;
    expect(await hub.call(url, { command: "rm -rf dist && npm test" })).toMatchObject({ needs: { kind: "risky" } });
    expect(await hub.call(url, { command: "sudo make check", confirmed: true })).toMatchObject({ needs: { kind: "terminal" } });
    expect((await proof(hub, id)).run).toBeNull();
    await expect(hub.call("/api/threads/nope/proof")).rejects.toMatchObject({ status: 404 });
    const auto = hub.db.createThread({ workspaceId: "app", title: "A", autoRunId: "a1-x" } as never);
    expect(await proof(hub, auto.id)).toMatchObject({ state: "none" });
    await expect(hub.call(`/api/threads/${auto.id}/proof/run`, { command: CHECK })).rejects.toMatchObject({ status: 409 });
  });
});
