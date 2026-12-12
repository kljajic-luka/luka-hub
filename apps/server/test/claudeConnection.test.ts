import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ClaudeConnection, loginLink, parseStatus } from "../src/claudeConnection.js";

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const link = "https://claude.ai/oauth/authorize?fixture";
const email = "owner@example.invalid";
function fixture() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "personal-test-")));
  roots.push(home);
  const dir = path.join(home, ".claude-personal");
  fs.mkdirSync(dir);
  const read = vi.fn(async () => parseStatus(1, JSON.stringify({ configDirectory: dir, apiProvider: "firstParty", loggedIn: false, authMethod: "none" }), dir));
  const login = vi.fn(() => spawn(process.execPath, ["-e", `
    console.log("${link}");
    process.stdin.once("data", b => process.exit(b.toString().trim() === "fake-code" ? 0 : 1))
  `], { env: { HOME: home } }));
  return { read, login, home, dir, service: new ClaudeConnection({ home, dir, stateDir: home, bin: "unused", read, login }) };
}

it("accepts only first-party personal subscriptions in the expected profile", () => {
  const data = { loggedIn: true, apiProvider: "firstParty", configDirectory: "/test", authMethod: "claude.ai", subscriptionType: "max", email };
  const read = (extra: object) => parseStatus(0, JSON.stringify({ ...data, ...extra }), "/test");
  expect(read({ loginExpiresAt: null })).toEqual({ state: "ready", email, expires: undefined });
  expect(read({ loginExpiresAt: "2030-01-01T00:00:00Z" }).expires).toBe(Date.UTC(2030, 0));
  for (const change of [{ subscriptionType: "team" }, { authMethod: "api_key" }, { authMethod: "oauth_token" },
    { configDirectory: "/other" }, { apiProvider: "other" }, { email: null }]) expect(read(change).state).toBe("blocked");
  expect(parseStatus(1, "broken", "/test").state).toBe("unknown");
  expect(parseStatus(2, JSON.stringify(data), "/test").state).toBe("unknown");
  expect(loginLink(link + "\n")).toBe(link);
  for (const bad of ["http://claude.ai", "https://claude.ai.example.org", "https://other@claude.ai"]) {
    expect(loginLink(link.replace("https://claude.ai", bad) + "\n")).toBeUndefined();
  }
});

it("checks the personal directory before launching anything", async () => {
  const { home, dir, read, login, service } = fixture();
  fs.rmdirSync(dir);
  fs.symlinkSync(home, dir);
  expect((await service.act("a", "start")).state).toBe("unknown");
  expect(read).not.toHaveBeenCalled();
  expect(login).not.toHaveBeenCalled();
});

it("one owner, no shared link, no stale codes, pin before use and refuse identity changes", async () => {
  const { service, read, login, home } = fixture();
  const [a, b] = await Promise.all([service.act("a", "start"), service.act("b", "start")]);
  expect(login).toHaveBeenCalledTimes(1);
  expect(a.id).toBeDefined();
  expect(b).toEqual({ state: "waiting" });
  await vi.waitFor(async () => expect((await service.status("a")).url).toBe(link));
  for (const [owner, code, id] of [["b", "fake-code", a.id], ["a", "bad\nline", a.id], ["a", "fake-code", "old"]]) {
    await service.act(owner!, "code", code, id);
    expect((await service.status("a")).sent).toBe(false);
  }
  read.mockResolvedValue({ state: "ready", email });
  const sent = await service.act("a", "code", "fake-code", a.id);
  expect(sent.url).toBeUndefined();
  await vi.waitFor(async () => expect((await service.status()).state).toBe("confirm"));
  expect(await service.allowed()).toBe(false);
  await service.act("a", "confirm", email);
  expect(await service.allowed()).toBe(true);
  expect(fs.readFileSync(path.join(home, "claude-personal.scope"), "utf8")).not.toContain(email);
  read.mockResolvedValue({ state: "ready", email: "other@example.invalid" });
  expect((await service.status()).state).toBe("blocked");
  read.mockResolvedValue({ state: "ready", email, expires: 1 });
  expect(await service.allowed()).toBe(false);
  read.mockResolvedValue({ state: "ready", email });
  service.reject();
  expect(await service.allowed()).toBe(false);
});

it("cancels, times out and forgets the old attempt", async () => {
  const { service } = fixture();
  const a = await service.act("a", "start");
  await service.act("b", "cancel", undefined, a.id);
  expect((await service.status()).state).toBe("waiting");
  await service.act("a", "cancel", undefined, a.id);
  vi.useFakeTimers();
  const next = await service.act("b", "start");
  expect(next.id).not.toBe(a.id);
  vi.advanceTimersByTime(300001);
  expect(await service.status()).toEqual({ state: "missing", failure: "timeout" });
});

it("handles a failed code, process shutdown and an out-of-band sign-in without replay", async () => {
  const { service, read, login } = fixture();
  const initial = await service.act("owner", "start");
  await vi.waitFor(async () => expect((await service.status("owner")).url).toBe(link));
  await service.act("owner", "code", "wrong-code", initial.id);
  await vi.waitFor(async () => expect((await service.status()).failure).toBe("failed"));
  await service.act("owner", "start");
  service.stop();
  read.mockResolvedValue({ state: "ready", email });
  expect((await service.status()).state).toBe("confirm");
  expect(login).toHaveBeenCalledTimes(2);
});

it("tracks readySync across unpinned, confirmed, blocked, expired, rejected, and waiting states", async () => {
  const { service, read } = fixture();
  expect(service.readySync()).toBe(false);

  read.mockResolvedValue({ state: "ready", email });
  expect((await service.status()).state).toBe("confirm");
  expect(service.readySync()).toBe(false);

  await service.act("a", "confirm", email);
  expect(service.readySync()).toBe(true);

  read.mockResolvedValue({ state: "ready", email: "other@example.invalid" });
  expect((await service.status()).state).toBe("blocked");
  expect(service.readySync()).toBe(false);

  read.mockResolvedValue({ state: "ready", email });
  expect((await service.status()).state).toBe("ready");
  expect(service.readySync()).toBe(true);

  read.mockResolvedValue({ state: "ready", email, expires: 1 });
  expect(await service.allowed()).toBe(false);
  expect(service.readySync()).toBe(false);

  read.mockResolvedValue({ state: "ready", email });
  expect(await service.allowed()).toBe(true);
  expect(service.readySync()).toBe(true);

  service.reject();
  expect(service.readySync()).toBe(false);

  const started = await service.act("a", "start");
  expect(started.state).toBe("waiting");
  expect(service.readySync()).toBe(false);
  await vi.waitFor(async () => expect((await service.status("a")).url).toBe(link));
  await service.act("a", "code", "fake-code", started.id);
  await vi.waitFor(async () => expect((await service.status()).state).toBe("ready"));
  expect(service.readySync()).toBe(true);
});
