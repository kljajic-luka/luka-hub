import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/infra/context.js";
import { createManagedHttpServer, registerCoreHttpMiddleware } from "../src/infra/http.js";
import { listenOnPrivateSocket, loadOrCreateHubToken } from "../src/infra/listeners.js";

const cleanups: Array<() => void | Promise<void>> = [];
const login = "owner@example.test";

async function stateDirectory() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "b2-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  return path.join(root, ".hub");
}

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

function request(options: http.RequestOptions) {
  return new Promise<number>((resolve, reject) => {
    const req = http.request({ path: "/api/me", ...options }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

describe("B2 auth security matrix", () => {
  it("fails closed on TCP and admits only bearer, verified Serve, or the private socket", async () => {
    const stateDir = await stateDirectory();
    const hubToken = await loadOrCreateHubToken(stateDir);
    const app = new Hono<AppEnv>();
    const verifyTailscaleServe = vi.fn(async () => false);
    registerCoreHttpMiddleware({
      app, alwaysEdit: false, attachmentsEnabled: false, listAgentSummaries: async () => []
    }, {
      hubToken, tailscaleAllowedUser: login, trustTailscaleHeader: true, verifyTailscaleServe,
      pingDb: () => true, bootId: "test"
    });
    app.post("/api/test-mutation", (c) => c.json({ ok: true }));
    const server = createManagedHttpServer(app, () => {});
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => { server.close(); });
    const port = (server.address() as AddressInfo).port;
    const tcp = { host: "127.0.0.1", port };
    const authority = `127.0.0.1:${port}`;
    const bearer = { authorization: `Bearer ${hubToken}` };
    const serve = { host: "hub.tail.test.ts.net", "x-forwarded-for": "100.101.102.103" };
    const userHeader = { "tailscale-user-login": login };

    expect(await request(tcp)).toBe(401);
    // A generic loopback proxy forwards the same headers as Serve.
    const proxy = http.createServer((req, res) => {
      const forward = http.request({ ...tcp, path: req.url, headers: req.headers }, (upstream) => {
        res.writeHead(upstream.statusCode ?? 500);
        upstream.pipe(res);
      });
      forward.on("error", () => res.destroy());
      req.pipe(forward);
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => { proxy.close(); });
    const proxyPort = (proxy.address() as AddressInfo).port;
    expect(await request({ ...tcp, port: proxyPort, headers: { ...serve, ...userHeader } })).toBe(401);
    expect(verifyTailscaleServe).toHaveBeenCalledTimes(1);
    expect(await request({ ...tcp, headers: serve })).toBe(401);
    expect(verifyTailscaleServe).toHaveBeenCalledTimes(1);
    expect(await request({ ...tcp, headers: { ...bearer, host: "foreign.example" } })).toBe(403);

    const post = (headers: Record<string, string>) => request({
      ...tcp, path: "/api/test-mutation", method: "POST", headers: { ...bearer, ...headers }
    });
    expect(await post({ "sec-fetch-site": "cross-site" })).toBe(403);
    expect(await post({ "sec-fetch-site": "same-site" })).toBe(403);
    for (const origin of ["null", "http://localhost", "http://127.0.0.1:1", `https://${authority}`]) {
      expect(await post({ "sec-fetch-site": "same-site", origin })).toBe(403);
    }
    expect(await post({ "sec-fetch-site": "same-site", origin: `http://${authority}` })).toBe(200);
    expect(await request({ ...tcp, headers: bearer })).toBe(200);

    verifyTailscaleServe.mockResolvedValue(true);
    expect(await request({ ...tcp, headers: { ...serve, ...userHeader } })).toBe(200);

    const ipc = await listenOnPrivateSocket(app, stateDir);
    cleanups.push(() => new Promise<void>((resolve) => ipc.server.close(() => resolve())));
    expect((await fs.stat(ipc.socketPath)).mode & 0o777).toBe(0o600);
    expect((await fs.stat(path.dirname(ipc.socketPath))).mode & 0o777).toBe(0o700);
    expect(await request({ socketPath: ipc.socketPath, headers: { host: "localhost" } })).toBe(200);
    expect(await request({ socketPath: ipc.socketPath, headers: serve })).toBe(401);
  });

  it("preserves the configured token and publishes one private token across concurrent first boots", async () => {
    const stateDir = await stateDirectory();
    const tokenPath = path.join(stateDir, "token");
    expect(await loadOrCreateHubToken(stateDir, "current-token")).toBe("current-token");
    await expect(fs.stat(tokenPath)).rejects.toMatchObject({ code: "ENOENT" });

    const [first, second] = await Promise.all([loadOrCreateHubToken(stateDir), loadOrCreateHubToken(stateDir)]);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);
    expect(await loadOrCreateHubToken(stateDir)).toBe(first);
    expect((await fs.stat(tokenPath)).mode & 0o777).toBe(0o600);
    expect(await fs.readdir(stateDir)).toEqual(["token"]);

    await fs.chmod(tokenPath, 0o644);
    await expect(loadOrCreateHubToken(stateDir)).rejects.toThrow("0600");
    expect(await loadOrCreateHubToken(stateDir, "current-token")).toBe("current-token");
  });
});
