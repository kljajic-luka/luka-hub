import fs from "node:fs/promises";
import path from "node:path";
import { lsof, parseLsofCwds } from "../../autoRun/strays.js";

/**
 * A development server that is already open can answer in place of the one a check starts, and
 * then the check tests the main folder's code (ADR 0081). Tools that ask `CI` refuse to share a
 * port. Those that only wait for an address, like start-server-and-test, take whatever is there.
 */
const PORT = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\btcp|\bhttp-get):(?:\/\/[\w.[\]:]{1,40}:)?(\d{2,5})\b|(?:(?<![\w-])--?p(?:ort)?|\bport|(?:\b|_)PORT)["']?[ \t]*[:=]?[ \t]*["']?(\d{2,5})\b/g;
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

/** One of these ports where a program that works inside `home` is listening. */
export async function openPort(ports: number[], home: string): Promise<number | null> {
  if (!ports.length) return null;
  const open = parseListeners(await lsof(["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-Fpn"])).filter(({ port }) => ports.includes(port));
  if (!open.length) return null;
  const [cwds, root] = await Promise.all([lsof(["-a", "-d", "cwd", "-p", [...new Set(open.map(({ pid }) => pid))].join(","), "-Fpn"]).then(parseLsofCwds), fs.realpath(home)]);
  return open.find(({ pid }) => `${cwds.get(pid) ?? ""}${path.sep}`.startsWith(root + path.sep))?.port ?? null;
}
