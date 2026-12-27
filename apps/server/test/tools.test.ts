import { describe, expect, it } from "vitest";
import { parseGhAuthAccounts, PersonalToolsMonitor } from "../src/tools.js";

describe("PersonalToolsMonitor", () => {
  it("parses gh auth status and enforces fail-closed kljajic-luka check", async () => {
    const parsed = parseGhAuthAccounts(
      [
        "github.com",
        "  ✓ Logged in to github.com account kljajic-luka (keyring)",
        "  - Active account: true",
        "  - Logged in to github.com account work-user (keyring)",
        "  - Active account: false"
      ].join("\n")
    );
    expect(parsed.accounts).toEqual(["kljajic-luka", "work-user"]);
    expect(parsed.activeAccount).toBe("kljajic-luka");

    let ghExecCount = 0;
    const okMonitor = new PersonalToolsMonitor({
      expectedGithubUser: "kljajic-luka",
      cloudflareMcpUrl: "https://mcp.cloudflare.example/sse",
      wranglerConfigPaths: ["/nonexistent/wrangler.toml"],
      baseEnv: { PATH: "/usr/bin", HIREAI_TOKEN: "secret" },
      execFileFn: async (cmd, args, opts) => {
        expect(opts.env.HIREAI_TOKEN).toBeUndefined();
        if (cmd === "gh" && args[0] === "--version") {
          ghExecCount += 1;
          return { stdout: "gh version 2.65.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "gh" && args[0] === "auth") {
          return {
            stdout: "Logged in to github.com account kljajic-luka (keyring)\nActive account: true\n",
            stderr: "",
            exitCode: 0
          };
        }
        if (cmd === "wrangler") {
          return { stdout: "wrangler 4.0.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[0] === "--version") {
          return { stdout: "git version 2.47.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[2] === "user.name") {
          return { stdout: "Luka Kljajic\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[2] === "user.email") {
          return { stdout: "owner@example.com\n", stderr: "", exitCode: 0 };
        }
        return { stdout: "", stderr: "", exitCode: 1 };
      }
    });

    const snap1 = await okMonitor.getStatus();
    expect(snap1.gh.status).toBe("ok");
    expect(snap1.gh.activeAccount).toBe("kljajic-luka");
    expect(snap1.cloudflare.cliInstalled).toBe(true);
    expect(snap1.cloudflare.mcpConfigured).toBe(true);
    expect(snap1.git.status).toBe("ok");

    // Second call uses TTL cache
    await okMonitor.getStatus();
    expect(ghExecCount).toBe(1);

    // Force refresh hits probe again
    await okMonitor.getStatus(true);
    expect(ghExecCount).toBe(2);
  });

  it("marks gh and git as blocked when a company account is active", async () => {
    const blockedMonitor = new PersonalToolsMonitor({
      expectedGithubUser: "kljajic-luka",
      wranglerConfigPaths: ["/nonexistent/wrangler.toml"],
      execFileFn: async (cmd, args) => {
        if (cmd === "gh" && args[0] === "--version") {
          return { stdout: "gh version 2.65.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "gh" && args[0] === "auth") {
          return {
            stdout: "Logged in to github.com account luka-hireai (keyring)\nActive account: true\n",
            stderr: "",
            exitCode: 0
          };
        }
        if (cmd === "wrangler") {
          return { stdout: "", stderr: "ENOENT", exitCode: 127 };
        }
        if (cmd === "git" && args[0] === "--version") {
          return { stdout: "git version 2.47.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[2] === "user.name") {
          return { stdout: "Luka\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[2] === "user.email") {
          return { stdout: "worker@hireai.example.com\n", stderr: "", exitCode: 0 };
        }
        return { stdout: "", stderr: "", exitCode: 1 };
      }
    });

    const snap = await blockedMonitor.getStatus();
    expect(snap.gh.status).toBe("blocked");
    expect(snap.gh.activeAccount).toBe("luka-hireai");
    expect(snap.cloudflare.status).toBe("missing");
    expect(snap.git.status).toBe("blocked");
  });
});
