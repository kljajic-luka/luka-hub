/**
 * The hub's relay for takes from Sotto on the iPhone (ADR 0086 decision 8), against a stand-in
 * for Sotto. Every text is made up.
 */
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { format } from "node:util";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/infra/config.js";
import type { AppEnv } from "../src/infra/context.js";
import { createManagedHttpServer, registerCoreHttpMiddleware } from "../src/infra/http.js";
import { ERROR_CODES, PROTOCOL_VERSION, REFUSAL_CODES, type RelayLimits, SOTTO_BINARY } from "../src/modules/sotto/relay.js";
import { MAX_TAKE_BYTES, registerSottoRoutes } from "../src/modules/sotto/routes.js";

const repo = path.resolve(import.meta.dirname, "../../..");
const swift = (name: string) => fs.readFileSync(path.join(repo, "apps/sotto/Sources/SottoCore", name), "utf8");
const HUB_TOKEN = "made-up-hub-token";
const TAKE = { v: 1, text: "The marmalade meeting could maybe move to Friday.", directions: ["make this shorter"] };
const RESULT = { v: 1, type: "result", text: "Marmalade on Friday?", changed: true, lost: 0 };

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

/** A program in Sotto's place. It notes how it was started, says it is ready, then does `then`. */
function standIn(then: string, ready = `say({ v: 1, type: "ready" });`) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-relay-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const binary = path.join(dir, "Sotto");
  fs.writeFileSync(binary, `#!${process.execPath}
const fs = require("node:fs");
const note = (name, value) => fs.writeFileSync(${JSON.stringify(dir)} + "/" + name, JSON.stringify(value));
const say = (line) => process.stdout.write((typeof line === "string" ? line : JSON.stringify(line)) + "\\n");
note("started", { argv: process.argv.slice(2), env: process.env, cwd: process.cwd(), pid: process.pid });
let input = "";
process.stdin.on("data", (chunk) => (input += chunk)).on("end", () => { note("take", input); if (input) answer(); });
const answer = () => { ${then} };
${ready}
`, { mode: 0o755 });
  const read = (name: string) => {
    const file = path.join(dir, name);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
  };
  return { dir, binary, read };
}

async function startHub(opts: { binary: string; enabled?: boolean; limits?: Partial<RelayLimits> }) {
  const app = new Hono<AppEnv>();
  registerCoreHttpMiddleware(
    { app, alwaysEdit: false, attachmentsEnabled: false, filesInReply: false, listAgentSummaries: async () => [] },
    { hubToken: HUB_TOKEN, pingDb: () => true, bootId: "test" }
  );
  registerSottoRoutes({ app }, { enabled: opts.enabled ?? true, binary: opts.binary, limits: opts.limits });
  const server = createManagedHttpServer(app, () => {});
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => {
    server.close(resolve);
    if ("closeAllConnections" in server) server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return (body: unknown, init: RequestInit & { query?: string } = {}) =>
    fetch(`${base}/api/sotto/takes${init.query ?? ""}`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      ...init,
      headers: { authorization: `Bearer ${HUB_TOKEN}`, ...init.headers }
    });
}

/** The lines of a stream, each with its event's name. */
async function lines(res: Response) {
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  return (await res.text()).split("\n\n").filter(Boolean).map((block) => ({
    event: /^event: (.*)$/m.exec(block)?.[1],
    data: JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "null")
  }));
}

const until = (check: () => unknown) => vi.waitFor(() => expect(check()).toBeTruthy(), { timeout: 5_000, interval: 20 });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const succeed = `say({ v: 1, type: "step", step: "sent", label: "Sent to Claude" }); say(${JSON.stringify(RESULT)}); process.exit(0);`;

describe("a take from the iPhone", { timeout: 30_000 }, () => {
  it("goes in on standard input, and the steps and the result come back", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.stubEnv("HUB_PLANTED_KEY", "never-hand-this-on");
    const sotto = standIn(succeed);
    const send = await startHub(sotto);
    // Written over several lines: Sotto still gets one.
    const got = await lines(await send(JSON.stringify(TAKE, null, 2)));
    expect(got).toEqual([
      { event: "step", data: { v: 1, type: "step", step: "sent", label: "Sent to Claude" } },
      { event: "result", data: RESULT }
    ]);
    expect(sotto.read("take")).toBe(`${JSON.stringify(TAKE)}\n`);
    const started = sotto.read("started");
    expect(started.argv).toEqual(["--remote"]);
    expect(started.cwd).toBe("/");
    // `__CF_USER_TEXT_ENCODING` is put there by macOS itself.
    const names = Object.keys(started.env).filter((name) => name !== "__CF_USER_TEXT_ENCODING");
    expect(["HOME", "LANG", "LOGNAME", "PATH", "TMPDIR", "USER"]).toEqual(expect.arrayContaining(names));
    expect(started.env.PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
  });

  it("cannot choose the program, an argument or a folder", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = standIn(succeed);
    const second = standIn(succeed);
    const send = await startHub(sotto);
    const planted = { binary: second.binary, args: ["--golden"], arguments: ["--golden"], cwd: second.dir, env: { PATH: second.dir } };
    const query = `?${new URLSearchParams({ binary: second.binary, args: "--golden", cwd: second.dir })}`;
    const res = await send({ ...TAKE, ...planted }, { query, headers: { "x-sotto-binary": second.binary, "x-binary": second.binary } });
    expect((await lines(res)).at(-1)?.event).toBe("result");
    expect(second.read("started")).toBeUndefined();
    expect(sotto.read("started")).toMatchObject({ argv: ["--remote"], cwd: "/" });
    expect(SOTTO_BINARY).toBe("/Applications/Sotto.app/Contents/MacOS/Sotto");
    // The hub itself never names a program: only a test does.
    expect(fs.readFileSync(path.join(repo, "apps/server/src/app.ts"), "utf8")).toContain("registerSottoRoutes(routeInfra, { enabled: Boolean(deps.sottoRelay) });");
  });

  it("is refused when it is too large or no take, and nothing is started", async () => {
    const sotto = standIn(succeed);
    const send = await startHub(sotto);
    const large = JSON.stringify({ ...TAKE, text: "a".repeat(MAX_TAKE_BYTES) });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(large));
        controller.close();
      }
    });
    // With its length in a header, and without one.
    for (const res of [await send(large), await send("", { body: stream, duplex: "half" } as RequestInit)]) {
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ v: 1, type: "refused", code: "tooLong" });
    }
    for (const body of ["{", "[]", "null", "\"a take\""]) {
      const res = await send(body);
      expect(res.status, body).toBe(400);
      expect(await res.json()).toMatchObject({ v: 1, type: "refused", code: "unreadable" });
    }
    expect(sotto.read("started")).toBeUndefined();
  });

  it("needs the hub's sign-in and the switch", async () => {
    const sotto = standIn(succeed);
    const on = await startHub(sotto);
    expect((await on(TAKE, { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    const off = await startHub({ ...sotto, enabled: false });
    expect((await off(TAKE, { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    const res = await off(TAKE);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ v: 1, type: "error", code: "switchedOff" });
    expect(sotto.read("started")).toBeUndefined();
  });

  it("is off unless HUB_SOTTO_RELAY says on", () => {
    for (const [value, on] of [[undefined, false], ["", false], ["off", false], ["true", false], ["1", false], ["on", true], [" ON ", true]] as const) {
      vi.stubEnv("HUB_SOTTO_RELAY", value);
      expect(loadConfig(os.tmpdir()).sottoRelay, String(value)).toBe(on);
    }
  });
});

// Each take starts a real process, which is slow on a busy Mac.
describe("a take that does not end well", { timeout: 30_000 }, () => {
  const last = async (then: string, opts: { ready?: string; limits?: Partial<RelayLimits> } = {}) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = standIn(then, opts.ready);
    const send = await startHub({ ...sotto, limits: { graceMs: 300, ...opts.limits } });
    const got = await lines(await send(TAKE));
    expect(got.filter((line) => line.event !== "step")).toHaveLength(1);
    // On a busy Mac it may be ended before it wrote anything.
    const started = sotto.read("started");
    await until(() => !started || !alive(started.pid));
    return { line: got.at(-1), sotto, log: String(log.mock.calls.at(-1)?.[0]) };
  };

  it("passes Sotto's own refusals and errors on", async () => {
    const refusal = { v: 1, type: "refused", code: "agentTask", message: "Later" };
    expect((await last(`say(${JSON.stringify(refusal)}); process.exit(0);`)).line).toEqual({ event: "refused", data: refusal });
    const error = { v: 1, type: "error", code: "atLimit", message: "Claude is at its limit" };
    const limited = await last(`say(${JSON.stringify(error)}); process.exit(0);`);
    expect(limited.line).toEqual({ event: "error", data: error });
    expect(limited.log).toMatch(/^\[sotto\] take ended: error atLimit, \d+ ms, 0 steps$/);
  });

  it("says so when Sotto stops without a last line, or writes without end", async () => {
    expect((await last(`process.exit(3);`)).line?.data).toMatchObject({ v: 1, type: "error", code: "failed" });
    expect((await last(`setInterval(() => say("x".repeat(9000)), 1);`, { limits: { answerBytes: 50_000 } })).line?.data).toMatchObject({ code: "failed" });
  });

  it("ends a take at the time limit, also when Sotto does not go", async () => {
    const stuck = await last(`process.on("SIGTERM", () => note("asked", true)); setInterval(() => {}, 1000);`, { limits: { takeMs: 1_000 } });
    expect(stuck.line?.data).toMatchObject({ v: 1, type: "error", code: "timedOut" });
    expect(stuck.sotto.read("asked")).toBe(true);
  });

  it("does not hand a take to a Sotto that does not know the relay, or not this version", async () => {
    // The planted case: an older Sotto takes no notice of `--remote` and starts as the app.
    const old = await last(succeed, { ready: "setInterval(() => {}, 1000);", limits: { readyMs: 300 } });
    expect(old.line?.data).toMatchObject({ type: "error", code: "notSetUp" });
    expect(old.sotto.read("take") ?? "").toBe("");
    const newer = await last(succeed, { ready: `say({ v: 2, type: "ready" });` });
    expect(newer.line?.data).toMatchObject({ type: "error", code: "notSetUp" });
    expect(newer.sotto.read("take") ?? "").toBe("");
  });

  it("says so when Sotto is not installed", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const send = await startHub({ binary: path.join(os.tmpdir(), "no-such-sotto") });
    expect(await lines(await send(TAKE))).toEqual([{ event: "error", data: expect.objectContaining({ code: "notSetUp" }) }]);
  });

  it("ends the run when the phone goes away, and has room for two at once", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const working = `setInterval(() => {}, 1000); process.on("SIGTERM", () => { note("asked", true); process.exit(0); }); say({ v: 1, type: "step", step: "sent", label: "Sent to Claude" });`;
    const sotto = standIn(working);
    const send = await startHub(sotto);
    const phones = [new AbortController(), new AbortController()];
    for (const phone of phones) expect((await send(TAKE, { signal: phone.signal })).status).toBe(200);
    const third = await send(TAKE);
    expect(third.status).toBe(503);
    expect(await third.json()).toMatchObject({ v: 1, type: "error", code: "busy" });
    await until(() => sotto.read("take"));
    phones.forEach((phone) => phone.abort());
    await until(() => sotto.read("asked"));
    await until(() => log.mock.calls.filter(([line]) => String(line).includes("phone gone")).length === 2);
    // Both places are free again.
    const again = new AbortController();
    expect((await send(TAKE, { signal: again.signal })).status).toBe(200);
    again.abort();
    await until(() => log.mock.calls.length === 3);
  });
});

describe("the log", { timeout: 30_000 }, () => {
  /** Runs `work` and returns everything it wrote, by whatever way. */
  async function written(work: () => Promise<unknown>): Promise<string> {
    const out: string[] = [];
    for (const name of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, name).mockImplementation((...args) => void out.push(format(...args)));
    for (const stream of [process.stdout, process.stderr]) vi.spyOn(stream, "write").mockImplementation((chunk) => (out.push(String(chunk)), true));
    await work();
    vi.restoreAllMocks();
    return out.join("\n");
  }

  it("holds counts and times, and nothing of a take, a header or an answer", async () => {
    const secretWord = "marmalade";
    const says = (line: unknown) => `process.stderr.write("${secretWord}"); say(${JSON.stringify(line)}); process.exit(0);`;
    const endings = [
      says({ ...RESULT, text: secretWord }),
      // An error line that quotes the take, in its message and in its code.
      says({ v: 1, type: "error", code: secretWord, message: secretWord }),
      says({ v: 1, type: "refused", code: "badSplit", message: secretWord }),
      says(`not json: ${secretWord}`),
      `process.stderr.write("${secretWord}"); throw new Error("${secretWord}");`
    ];
    const text = await written(async () => {
      for (const ending of endings) {
        const send = await startHub(standIn(ending));
        await (await send(TAKE, { headers: { "x-planted": secretWord }, query: `?planted=${secretWord}` })).text();
      }
      const send = await startHub(standIn(succeed));
      await send(`{"text":"${secretWord}`);
      await send({ ...TAKE, text: secretWord.repeat(20_000) });
    });
    expect(text.toLowerCase()).not.toContain(secretWord);
    expect(text.split("\n").filter(Boolean)).toHaveLength(endings.length);
    for (const line of text.split("\n").filter(Boolean)) expect(line).toMatch(/^\[sotto\] take ended: (result|(error|refused) (failed|badSplit|unknown)), \d+ ms, \d+ steps$/);
  });

  it("would show a word that was logged", async () => {
    // The planted case for the test above: a log line with a take in it is found.
    expect(await written(async () => console.warn("[sotto]", TAKE))).toContain("marmalade");
  });
});

describe("the protocol", () => {
  it("is the same in the hub and in Sotto", () => {
    const take = swift("RemoteTake.swift");
    const cases = (name: string) => {
      const body = new RegExp(`enum ${name}: String.*?\\{([\\s\\S]*?)\\n(?:\\}|\\n)`).exec(take)?.[1] ?? "";
      return [...body.matchAll(/^ {2}case (.*)$/gm)].flatMap(([, names]) => names.split(",").map((one) => one.trim()));
    };
    expect(cases("RemoteError").sort()).toEqual([...ERROR_CODES].sort());
    expect(cases("RemoteRefusal").sort()).toEqual([...REFUSAL_CODES].sort());
    expect(take).toContain(`static let version = ${PROTOCOL_VERSION}\n`);
    expect(take).toContain(`static let lineBytes = ${MAX_TAKE_BYTES / 1024} * 1024\n`);
  });

  it("starts Sotto without the app in one line, for exactly one argument", () => {
    const main = fs.readFileSync(path.join(repo, "apps/sotto/Sources/Sotto/main.swift"), "utf8");
    expect(main.match(/RemoteMode/g)).toHaveLength(1);
    expect(main).toContain(`if arguments == ["--remote"] { RemoteMode.run() }`);
  });
});
