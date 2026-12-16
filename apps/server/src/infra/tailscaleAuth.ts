import { execFile } from "node:child_process";
import type { Socket } from "node:net";
import os from "node:os";
import { promisify } from "node:util";

const exec = promisify(execFile);
const TAILSCALE_APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const NETWORK_EXTENSION = "io.tailscale.ipn.macsys.network-extension";
const SIGNING_TEAM = "W5364U7YZB";

export type TailscaleServeVerifier = (socket: Socket, address: string, login: string) => Promise<boolean>;

async function run(bin: string, args: string[]): Promise<string> {
  const result = await exec(bin, args, {
    encoding: "utf8",
    env: { HOME: os.homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TAILSCALE_BE_CLI: "1" },
    maxBuffer: 2 * 1024 * 1024,
    timeout: 1_500
  });
  return result.stdout;
}

function verifySignature(binary: string, identifier: string): Promise<string> {
  return run("/usr/bin/codesign", [
    "--verify", "--strict", `-R=anchor apple generic and identifier "${identifier}" and certificate leaf[subject.OU] = "${SIGNING_TEAM}"`,
    binary
  ]);
}

function endpoint(address: string | undefined, port: number | undefined): string {
  const ip = address?.replace(/^::ffff:/, "");
  return `${ip}${ip?.includes(":") ? "." : ":"}${port}`;
}

async function verifyMacServePeer(socket: Socket): Promise<boolean> {
  const source = endpoint(socket.remoteAddress, socket.remotePort);
  const target = endpoint(socket.localAddress, socket.localPort);
  const processes = await run("/bin/ps", ["-ax", "-o", "pid=,uid=,comm="]);
  for (const row of processes.split("\n")) {
    const match = row.trim().match(/^(\d+)\s+0\s+(\/Library\/SystemExtensions\/[\da-f-]+\/\S+)$/i);
    if (!match) continue;
    const [, pid, binary] = match;
    if (!binary.endsWith(`/${NETWORK_EXTENSION}.systemextension/Contents/MacOS/${NETWORK_EXTENSION}`)) continue;

    // macOS 27 limits the TCP table returned by netstat for the Node daemon.
    // nettop reports live sockets for the selected system extension process.
    const connections = await run("/usr/bin/nettop", [
      "-n", "-L", "1", "-m", "tcp", "-t", "loopback", "-p", pid, "-J", "state"
    ]);
    const connected = connections.split("\n").some((line) =>
      line === `tcp4 ${source}<->${target},Established,` ||
      line === `tcp6 ${source}<->${target},Established,`
    );
    if (!connected || socket.destroyed) continue;

    // Confirm the PID still belongs to that root process before trusting the connection.
    const current = (await run("/bin/ps", ["-p", pid, "-o", "uid=,comm="])).trim();
    if (current.replace(/^0\s+/, "") !== binary) continue;
    await Promise.all([
      verifySignature(binary, NETWORK_EXTENSION),
      verifySignature(TAILSCALE_APP, "io.tailscale.ipn.macsys")
    ]);
    return !socket.destroyed;
  }
  return false;
}

export function createMacTailscaleServeVerifier(): TailscaleServeVerifier | undefined {
  if (process.platform !== "darwin") return;
  const peers = new WeakMap<Socket, Promise<boolean>>();
  return async (socket, address, login) => {
    try {
      let peer = peers.get(socket);
      if (!peer) {
        peer = verifyMacServePeer(socket).catch(() => false);
        peers.set(socket, peer);
      }
      if (!(await peer) || socket.destroyed) return false;
      // "tailscale whois" uses the installed daemon's LocalAPI. Looking up a
      // forwarded IP alone would allow a local client to replay somebody's IP.
      const output = await run(TAILSCALE_APP, ["whois", "--json", address]);
      const result = JSON.parse(output) as {
        Node?: { Tags?: string[] };
        UserProfile?: { LoginName?: string };
      };
      return !socket.destroyed && Boolean(result.Node) && !result.Node?.Tags?.length &&
        result.UserProfile?.LoginName?.toLowerCase() === login.toLowerCase();
    } catch {
      return false;
    }
  };
}
