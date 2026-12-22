import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { lsof, parseLsofCwds } from "../../autoRun/strays.js";

/**
 * A development server that is already open can answer in place of the one a check starts, and
 * then the check tests the code of another folder or another project (ADR 0081). Tools that ask `CI` refuse to share a
 * port. Those that only wait for an address, like start-server-and-test, take whatever is there.
 */
const PORT = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\btcp|\bhttp-get):(?:\/\/[\w.[\]:]{1,40}:)?(\d{2,5})\b|(?:(?<![\w-])--?p(?:ort)?|\bport|(?:\b|_)PORT)["']?[ \t]*(?::-|[:=]|\|\||\?\?)?[ \t]*["']?(\d{2,5})\b/g;
const WAITS = /\b(?:start-server-and-test|start-test|server-test|wait-on|wait-port)\b([^\n]*)/g;

/** The ports a check names. */
export function portsIn(text: string): number[] {
  const found = [...text.matchAll(PORT)].map(([, a, b]) => a ?? b);
  for (const [, rest] of text.matchAll(WAITS)) found.push(...(rest.match(/(?<![\w.])\d{2,5}(?![\w.])/g) ?? []));
  return [...new Set(found.map(Number))].filter((port) => port > 0 && port < 65_536);
}

/** `lsof -Fpn` for sockets: a `p<pid>` line, then an `n<address>:<port>` line for each. */
export function parseListeners(out: string): { pid: number; port: number }[] {
  let pid = 0;
  return out.split("\n").flatMap((line) => {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    const port = /^n.*:(\d+)$/.exec(line)?.[1];
    return port && pid ? [{ pid, port: Number(port) }] : [];
  });
}

/** Whether somebody develops here: a checkout of this repository, or a Node project of any name. A database works elsewhere. */
async function developed(dir: string, checkouts: string[], home: string): Promise<boolean> {
  if (checkouts.some((root) => `${dir}${path.sep}`.startsWith(root + path.sep))) return true;
  for (let at = dir; at !== home && at !== path.dirname(at); at = path.dirname(at)) {
    if (await fs.stat(path.join(at, "package.json")).then((s) => s.isFile(), () => false)) return true;
  }
  return false;
}

/** One of these ports where a program of a project is listening. `checkouts`: the folders of this one. */
export async function openPort(ports: number[], checkouts: string[]): Promise<number | null> {
  if (!ports.length) return null;
  const open = parseListeners(await lsof(["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-Fpn"])).filter(({ port }) => ports.includes(port));
  if (!open.length) return null;
  const cwds = parseLsofCwds(await lsof(["-a", "-d", "cwd", "-p", [...new Set(open.map(({ pid }) => pid))].join(","), "-Fpn"]));
  for (const { pid, port } of open) if (await developed(cwds.get(pid) ?? path.sep, checkouts, os.homedir())) return port;
  return null;
}
