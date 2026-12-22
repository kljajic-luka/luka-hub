import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

/**
 * Runs a reader for files nobody has checked (ADR 0064 decisions 10 and 11): a child process
 * without secrets, writing, child processes or a network, which gets the file on stdin and
 * answers in JSON lines. The parent watches its time, memory and output.
 */

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
/** macOS: whatever runs in the child, it cannot connect, write a file or start a program. */
const SANDBOX_PROFILE = "(version 1)(allow default)(deny network*)(deny process-fork)(deny file-write*)";

/** What a child may touch in his home folder. Without this, reading there is not limited. */
export interface HomeAccess {
  /** The only folders in his home folder it may read. */
  folders: string[];
  /** It may write in them too. Only for work that opens none of his files. */
  write?: boolean;
}

/** The same command, without a network, writing or child processes where the system can refuse them. */
export function sandboxed(command: string, args: string[], home?: HomeAccess): [string, string[]] {
  if (process.platform !== "darwin") return [command, args];
  let profile = SANDBOX_PROFILE;
  const params: string[] = [];
  if (home) {
    const folders = home.folders.map((folder, i) => {
      params.push("-D", `FOLDER${i}=${folder}`);
      return `(subpath (param "FOLDER${i}"))`;
    });
    params.push("-D", `HOME=${os.userInfo().homedir}`);
    // Names stay visible, contents do not: the system looks at folders on the way to its own files.
    profile += `(deny file-read-data (subpath (param "HOME")))`;
    // A rule that names no folder would allow them all.
    if (folders.length) profile += `(allow file-read-data ${folders.join(" ")})`;
    if (home.write && folders.length) profile += `(allow file-write* ${folders.join(" ")})`;
  }
  return [SANDBOX_EXEC, [...params, "-p", profile, command, ...args]];
}

/**
 * For a page nobody has checked, whose own scripts run: on top of `SANDBOX_PROFILE` it reads
 * nothing but the system's own files, and cannot open an app, talk to one, make a sound, or touch
 * the clipboard.
 */
const SEALED_PROFILE = `${SANDBOX_PROFILE}(deny file-read-data)(allow file-read-data (literal "/") (subpath "/System") (subpath "/usr")
  (subpath "/Library/Fonts") (subpath "/dev") (subpath "/private/var/db/timezone"))(deny lsopen)(deny appleevent-send)
  (deny mach-lookup (global-name-regex #"^com[.]apple[.](audio|speech|pasteboard|nsurlsessiond)"))`;

/** macOS only. */
export const sealed = (command: string, args: string[]): [string, string[]] => [SANDBOX_EXEC, ["-p", SEALED_PROFILE, command, ...args]];

/**
 * The command that runs a script which may read itself and `readable`, and nothing else. Node
 * refuses other files, writing and child processes everywhere. macOS also refuses connections;
 * on other systems the script only finds no ready-made way to open one.
 */
export function isolatedNode(script: string, opts: { readable: string[]; heapMb: number; args?: string[] }): [string, string[]] {
  return sandboxed(process.execPath, [
    "--permission",
    ...[script, ...opts.readable].map((file) => `--allow-fs-read=${file}`),
    `--max-old-space-size=${opts.heapMb}`,
    script,
    ...(opts.args ?? [])
  ]);
}

/** The memory the child uses now, in bytes. A heap limit alone does not cover buffers. */
function childMemory(pid: number): Promise<number> {
  return new Promise((resolve) => {
    const ps = spawn("/bin/ps", ["-o", "rss=", "-p", String(pid)], { stdio: ["ignore", "pipe", "ignore"], env: {} });
    let out = "";
    ps.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("latin1")));
    ps.on("error", () => resolve(0));
    ps.on("close", () => resolve((Number.parseInt(out, 10) || 0) * 1024));
  });
}

/**
 * Why a child gave no answer. `too_heavy`: time or memory. `too_large`: it wrote more than
 * allowed. `garbled`: no JSON. `cancelled`: nobody wants the answer any more. `ended`: it
 * stopped by itself, with this exit.
 */
export type IsolatedStop =
  | { why: "too_heavy" | "too_large" | "garbled" | "not_started" | "cancelled" }
  | { why: "ended"; code: number | null; signal: NodeJS.Signals | null };

/** `onLine` gets each JSON line, and returns the answer once it has one. */
export async function runIsolated<T>(opts: {
  command: [string, string[]];
  /** The stored file. It is piped in: the child never learns where it is. */
  file: string;
  limits: { timeoutMs: number; maxRssBytes: number; maxOutputBytes: number };
  onLine: (line: unknown) => T | undefined;
  signal?: AbortSignal;
}): Promise<{ answer: T } | { stopped: IsolatedStop }> {
  const { limits, signal } = opts;
  const input = await fs.promises.open(opts.file, "r");
  try {
    if (signal?.aborted) return { stopped: { why: "cancelled" } };
    return await new Promise((resolve) => {
      const [command, args] = opts.command;
      // No environment: the hub's own holds keys the child has no use for.
      const child = spawn(command, args, { stdio: [input.fd, "pipe", "ignore"], env: {}, cwd: os.tmpdir() });

      let settled = false;
      let received = 0;
      let buffered: Buffer[] = [];
      const finish = (result: { answer: T } | { stopped: IsolatedStop }) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        clearInterval(memory);
        signal?.removeEventListener("abort", cancel);
        child.kill("SIGKILL");
        resolve(result);
      };
      const stop = (stopped: IsolatedStop) => finish({ stopped });
      const cancel = () => stop({ why: "cancelled" });
      const deadline = setTimeout(() => stop({ why: "too_heavy" }), limits.timeoutMs);
      const memory = setInterval(() => {
        if (child.pid) void childMemory(child.pid).then((rss) => rss > limits.maxRssBytes && stop({ why: "too_heavy" }));
      }, 250);
      signal?.addEventListener("abort", cancel);
      child.stdout!.on("data", (chunk: Buffer) => {
        if (settled) return;
        received += chunk.length;
        if (received > limits.maxOutputBytes) return stop({ why: "too_large" });
        buffered.push(chunk);
        if (!chunk.includes(10)) return;
        const lines = Buffer.concat(buffered).toString("utf8").split("\n");
        buffered = [Buffer.from(lines.pop()!)];
        try {
          for (const line of lines) {
            const answer = line ? opts.onLine(JSON.parse(line)) : undefined;
            if (answer !== undefined) return finish({ answer });
          }
        } catch {
          stop({ why: "garbled" });
        }
      });
      child.on("error", () => stop({ why: "not_started" }));
      child.on("close", (code, ended) => stop({ why: "ended", code, signal: ended }));
    });
  } finally {
    await input.close().catch(() => undefined);
  }
}

/** Runs at most `max` pieces of work at once, so a batch of files does not take over the Mac. */
export function createSlots(max: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (work) => {
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
