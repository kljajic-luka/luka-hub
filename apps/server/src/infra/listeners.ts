import { createAdaptorServer } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, link, lstat, mkdir, open, rm } from "node:fs/promises";
import type { Socket } from "node:net";
import path from "node:path";
import type { AppHono } from "./context.js";

async function ensureStateDirectory(stateDir: string): Promise<number> {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const state = await lstat(stateDir);
  if (!state.isDirectory() || state.uid !== process.getuid?.() || (state.mode & 0o022) !== 0) {
    throw new Error("Hub auth requires a user-owned state directory without group or other write access");
  }
  return state.uid;
}

export async function loadOrCreateHubToken(stateDir: string, configured?: string): Promise<string> {
  const token = configured?.trim();
  if (token) return token;

  const uid = await ensureStateDirectory(stateDir);
  const tokenPath = path.join(stateDir, "token");
  const readToken = async () => {
    // Refuse to follow symlinks or block on a pipe swapped in for the token.
    const file = await open(tokenPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.uid !== uid || (stat.mode & 0o777) !== 0o600 || stat.size !== 65) {
        throw new Error("Expected a user-owned 0600 hub token file");
      }
      const text = await file.readFile("utf8");
      if (!/^[0-9a-f]{64}\n$/.test(text)) throw new Error("Invalid hub token file");
      return text.trim();
    } finally {
      await file.close();
    }
  };

  try {
    return await readToken();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  // Publish a fully written token without replacing the winner of a concurrent boot.
  const temporary = path.join(stateDir, `.token-${randomBytes(16).toString("hex")}`);
  const file = await open(temporary, "wx", 0o600);
  try {
    try {
      await file.chmod(0o600);
      await file.writeFile(`${randomBytes(32).toString("hex")}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await link(temporary, tokenPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  } finally {
    await rm(temporary, { force: true });
  }
  return readToken();
}

const localSockets = new WeakSet<Socket>();

export function isLocalSocket(socket?: Socket): boolean {
  return socket !== undefined && localSockets.has(socket);
}

export async function listenOnPrivateSocket(app: AppHono, stateDir: string) {
  const directory = path.resolve(stateDir, "ipc");
  const socketPath = path.join(directory, "hub.sock");
  const maxPathBytes = process.platform === "darwin" ? 103 : 107;
  if (Buffer.byteLength(socketPath) > maxPathBytes) throw new Error("Hub Unix socket path is too long");

  const uid = await ensureStateDirectory(stateDir);
  await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  const stat = await lstat(directory);
  // macOS does not enforce socket file permissions on connect. The directory
  // must already be private when bind creates the socket.
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o777) !== 0o700) {
    throw new Error("Hub Unix socket requires a user-owned 0700 IPC directory");
  }

  const server = createAdaptorServer({ fetch: app.fetch });
  server.on("connection", (socket) => localSockets.add(socket));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  try {
    await chmod(socketPath, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return { server, socketPath };
}
