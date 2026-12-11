import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGY_FORCE_FILE_TOKEN_STORAGE_ENV } from "@luka-ai-hub/core";

/**
 * One home folder per Google AI Pro account (ADR 0013): `.hub/agy-accounts/<slot>/`.
 * There are two, A1 and A3. A2 was retired on 2026-12-12 (ADR 0053); the other two keep their
 * numbers, so old runs and threads still name the right account.
 *
 * agy keeps its login per home folder. On macOS it tries `/usr/bin/security` unless
 * `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` is set; with HOME pointed at one of these
 * folders (where `Library/Keychains` is never linked), `security` writes pop up a
 * system "Keychain Not Found" dialog and time out after 5s. Setting that env var
 * forces agy directly to its in-folder file store so the logins stay apart quietly.
 */

export const AGY_ACCOUNT_SLOTS = [1, 3] as const;
export type AgyAccountSlot = (typeof AGY_ACCOUNT_SLOTS)[number];

export function isAgyAccountSlot(value: unknown): value is AgyAccountSlot {
  return typeof value === "number" && (AGY_ACCOUNT_SLOTS as readonly number[]).includes(value);
}

export function agyAccountLabel(slot: number): string {
  return `A${slot}`;
}

export function agyAccountHome(accountsDir: string, slot: AgyAccountSlot): string {
  return path.join(accountsDir, String(slot));
}

/**
 * Luka's own setup linked into every account folder, so agy's terminal commands keep
 * the same git identity, ssh keys, gh login and Xcode tools. Shell rc files are left
 * out on purpose: they expand `$HOME` to the account folder. PATH comes from the hub.
 */
export const LINKED_HOME_ENTRIES = [
  ".gitconfig",
  ".gitignore_global",
  ".ssh",
  ".gnupg",
  ".config/git",
  ".config/gh",
  ".npmrc",
  "Library/Developer"
] as const;

/** Creates the folder (private to Luka) and links in whatever of his setup exists. */
export function ensureAgyAccountHome(home: string, realHome: string = os.homedir()): void {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  for (const entry of LINKED_HOME_ENTRIES) {
    const source = path.join(realHome, entry);
    const target = path.join(home, entry);
    if (!fs.existsSync(source)) continue;
    try {
      fs.lstatSync(target);
      continue; // already there (link or a real file agy made): leave it
    } catch {
      // missing: link it
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.symlinkSync(source, target);
    } catch {
      // Best effort: a missing link only loses that convenience.
    }
  }
}

/** agy's own state under a home folder. */
export function agyCliDir(home: string): string {
  return path.join(home, ".gemini", "antigravity-cli");
}

const EMAIL_LINE = /authenticated successfully as ([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const LOG_TAIL_BYTES = 256 * 1024;

function readTail(file: string, bytes: number): string {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, bytes);
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, size - length);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function lastEmail(text: string): string | null {
  let found: string | null = null;
  for (const m of text.matchAll(EMAIL_LINE)) found = m[1] ?? found;
  return found;
}

/**
 * The account's email, from agy's own log line "OAuth: authenticated successfully as
 * <email>". agy has no command that prints it, and the usage JSON carries none.
 */
export function readAgyAccountEmail(home: string): string | null {
  const dir = agyCliDir(home);
  const fromMain = lastEmail(readTail(path.join(dir, "cli.log"), LOG_TAIL_BYTES));
  if (fromMain) return fromMain;
  try {
    const logs = fs
      .readdirSync(path.join(dir, "log"))
      .filter((f) => f.endsWith(".log"))
      .sort()
      .reverse()
      .slice(0, 5);
    for (const f of logs) {
      const email = lastEmail(readTail(path.join(dir, "log", f), LOG_TAIL_BYTES));
      if (email) return email;
    }
  } catch {
    // no logs yet
  }
  return null;
}

const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

/** The local files agy keeps for one conversation, relative to its CLI dir. */
function conversationEntries(id: string): string[] {
  return [
    path.join("conversations", `${id}.db`),
    path.join("conversations", `${id}.db-wal`),
    path.join("conversations", `${id}.db-shm`),
    path.join("brain", id),
    path.join("annotations", `${id}.pbtxt`)
  ];
}

function mtimeOf(file: string): number {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return -1;
  }
}

/**
 * Makes sure `targetHome` holds the newest local copy of conversation `id`, copied from
 * whichever of `sourceHomes` last ran it. This is what lets `agy --conversation <id>`
 * try to resume on another account (ADR 0013, decision 2). Returns where it came from,
 * or null when nothing had to move.
 */
export function syncAgyConversation(id: string, targetHome: string, sourceHomes: string[]): string | null {
  if (!CONVERSATION_ID.test(id)) return null;
  const dbRel = path.join("conversations", `${id}.db`);
  const targetDb = path.join(agyCliDir(targetHome), dbRel);
  const targetTime = mtimeOf(targetDb);
  let best: { home: string; time: number } | null = null;
  for (const home of sourceHomes) {
    if (path.resolve(home) === path.resolve(targetHome)) continue;
    const time = mtimeOf(path.join(agyCliDir(home), dbRel));
    if (time > targetTime && (!best || time > best.time)) best = { home, time };
  }
  if (!best) return null;
  for (const rel of conversationEntries(id)) {
    const from = path.join(agyCliDir(best.home), rel);
    const to = path.join(agyCliDir(targetHome), rel);
    if (!fs.existsSync(from)) {
      // A stale WAL from an older copy would corrupt the fresh database.
      if (rel.endsWith("-wal") || rel.endsWith("-shm")) fs.rmSync(to, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(from, to, { recursive: true, preserveTimestamps: true });
  }
  return best.home;
}

async function mtimeOfAsync(file: string): Promise<number> {
  try {
    return (await fs.promises.stat(file)).mtimeMs;
  } catch {
    return -1;
  }
}

async function pathExistsAsync(file: string): Promise<boolean> {
  try {
    await fs.promises.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Non-blocking variant of `syncAgyConversation` using async `fs/promises` staging + atomic rename. */
export async function syncAgyConversationAsync(
  id: string,
  targetHome: string,
  sourceHomes: string[]
): Promise<string | null> {
  if (!CONVERSATION_ID.test(id)) return null;
  const dbRel = path.join("conversations", `${id}.db`);
  const targetDb = path.join(agyCliDir(targetHome), dbRel);
  const targetTime = await mtimeOfAsync(targetDb);
  let best: { home: string; time: number } | null = null;
  for (const home of sourceHomes) {
    if (path.resolve(home) === path.resolve(targetHome)) continue;
    const time = await mtimeOfAsync(path.join(agyCliDir(home), dbRel));
    if (time > targetTime && (!best || time > best.time)) best = { home, time };
  }
  if (!best) return null;
  for (const rel of conversationEntries(id)) {
    const from = path.join(agyCliDir(best.home), rel);
    const to = path.join(agyCliDir(targetHome), rel);
    if (!(await pathExistsAsync(from))) {
      if (rel.endsWith("-wal") || rel.endsWith("-shm")) {
        await fs.promises.rm(to, { force: true });
      }
      continue;
    }
    await fs.promises.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    const stage = `${to}.staging-${process.pid}-${Date.now()}`;
    await fs.promises.rm(stage, { recursive: true, force: true });
    await fs.promises.cp(from, stage, { recursive: true, preserveTimestamps: true });
    await fs.promises.rm(to, { recursive: true, force: true });
    await fs.promises.rename(stage, to);
  }
  return best.home;
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Manual shell command to sign one isolated account folder in without macOS Keychain prompts. */
export function formatAgySignInCommand(home: string, agyBin: string): string {
  return `HOME=${shellQuote(home)} ${AGY_FORCE_FILE_TOKEN_STORAGE_ENV}=1 ${shellQuote(agyBin)}`;
}

/** A double-clickable script that signs one account folder in to agy. */
export function writeAgySignInScript(opts: {
  accountsDir: string;
  slot: AgyAccountSlot;
  home: string;
  agyBin: string;
}): string {
  const file = path.join(opts.accountsDir, `sign-in-${opts.slot}.command`);
  const script = [
    "#!/bin/zsh",
    `# Luka AI Hub: sign Google account ${agyAccountLabel(opts.slot)} in to Antigravity (ADR 0013).`,
    `export HOME=${shellQuote(opts.home)}`,
    `export ${AGY_FORCE_FILE_TOKEN_STORAGE_ENV}=1`,
    'cd "$HOME"',
    `echo "Signing in Google account ${agyAccountLabel(opts.slot)} for the hub."`,
    'echo "Pick the Google account in the browser. When agy shows its prompt you are done: type /exit or close this window."',
    `exec ${shellQuote(opts.agyBin)}`,
    ""
  ].join("\n");
  fs.mkdirSync(opts.accountsDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, script, { mode: 0o700 });
  fs.chmodSync(file, 0o700);
  return file;
}
