import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyHapticEdits,
  applyTokenEdits,
  CraftLabError,
  HAPTICS_PATH,
  saveCraftTokens,
  STYLES_PATH,
  validateCraftSave
} from "../src/craftLab.js";
import { createAppServer } from "../src/server.js";

/** ADR 0048 A6: Craft Lab Save. */

const CSS = `@theme static {
  --color-fg: oklch(93% 0.004 285);
  --color-fg-3: oklch(66% 0.008 285);
}

:root {
  --press-scale: 0.97;
  --spring-appear: linear(0, 1);
}

[data-theme="light"] {
  --color-fg: oklch(20% 0.004 285);
}
`;

describe("Craft Lab token edits", () => {
  it("writes dark values in @theme, light values in the light block, motion in :root", () => {
    const out = applyTokenEdits(CSS, {
      colors: [
        { theme: "dark", name: "--color-fg-3", value: "oklch(70% 0.01 285)" },
        { theme: "light", name: "--color-fg", value: "oklch(18% 0.004 285)" }
      ],
      motion: { "--press-scale": "0.95" }
    });
    expect(out).toContain("--color-fg-3: oklch(70% 0.01 285);");
    expect(out).toContain("--color-fg: oklch(93% 0.004 285);");
    expect(out).toContain("--color-fg: oklch(18% 0.004 285);");
    expect(out).toContain("--press-scale: 0.95;");
    expect(out.length - CSS.length).toBeLessThan(10);
  });

  it("adds a light override the light block did not have yet", () => {
    const out = applyTokenEdits(CSS, { colors: [{ theme: "light", name: "--color-fg-3", value: "oklch(45% 0.008 285)" }] });
    const light = out.slice(out.indexOf('[data-theme="light"]'));
    expect(light).toContain("  --color-fg-3: oklch(45% 0.008 285);\n}");
  });

  it("refuses tokens that do not exist", () => {
    expect(() => applyTokenEdits(CSS, { colors: [{ theme: "dark", name: "--color-nope", value: "oklch(1% 0 0)" }] })).toThrow(
      CraftLabError
    );
  });

  it("validates names and values before anything touches git", () => {
    expect(() => validateCraftSave({ colors: [{ theme: "dark", name: "--color-fg", value: "#fff" }] })).toThrow(/oklch/);
    expect(() => validateCraftSave({ colors: [{ theme: "dark", name: "--bg; }", value: "oklch(1% 0 0)" }] })).toThrow();
    expect(() => validateCraftSave({ motion: { "--press-scale": "0.5" } })).toThrow();
    expect(() => validateCraftSave({ motion: { "--anything": "1" } })).toThrow();
    expect(() => validateCraftSave({ haptics: { send: "explode" } })).toThrow();
    // Motion tokens v2 (E1): nothing above 300 ms except the hop, which is a moment.
    expect(() => validateCraftSave({ motion: { "--dur-appear": "320ms" } })).toThrow(/300ms/);
    expect(() => validateCraftSave({ motion: { "--spring-soft": "linear(0, 1)" } })).toThrow(/Not a motion token/);
    expect(validateCraftSave({ motion: { "--moment-hop": "450ms", "--bounce-hop": "0.3" } }).motion).toEqual({ "--moment-hop": "450ms", "--bounce-hop": "0.3" });
    expect(validateCraftSave({ motion: { "--spring-appear": "linear(0, 0.5, 1)" }, haptics: { send: "medium" } })).toEqual({
      motion: { "--spring-appear": "linear(0, 0.5, 1)" },
      haptics: { send: "medium" }
    });
  });

  it("updates known haptic events only", () => {
    expect(JSON.parse(applyHapticEdits('{"send":"light"}', { send: "medium" }))).toEqual({ send: "medium" });
    expect(() => applyHapticEdits('{"send":"light"}', { nope: "light" })).toThrow();
  });
});

describe("Craft Lab edits on the real tokens.css", () => {
  it("finds every token the Lab can send, in both themes", () => {
    const css = fs.readFileSync(path.resolve(import.meta.dirname, "../../web/src/styles/tokens.css"), "utf8");
    const out = applyTokenEdits(css, {
      colors: [
        { theme: "dark", name: "--color-fg-3", value: "oklch(70% 0.01 285)" },
        { theme: "light", name: "--color-fg-3", value: "oklch(45% 0.01 285)" },
        { theme: "dark", name: "--color-surface-canvas", value: "oklch(19% 0.004 285)" }
      ],
      motion: {
        "--press-scale": "0.96",
        "--dur-appear": "280ms",
        "--bounce-appear": "0.2",
        "--spring-appear": "linear(0, 0.5, 1)",
        "--dur-slide": "260ms",
        "--moment-hop": "450ms",
        "--bounce-hop": "0.25"
      }
    });
    expect(out).toContain("--press-scale: 0.96;");
    expect(out).toContain("--dur-appear: 280ms;");
    expect(out).toContain("--bounce-appear: 0.2;");
    expect(out).toContain("--spring-appear: linear(0, 0.5, 1);");
    expect(out).toContain("--dur-slide: 260ms;");
    expect(out).toContain("--moment-hop: 450ms;");
    expect(out).toContain("--bounce-hop: 0.25;");
    expect(out).toContain("--color-fg-3: oklch(70% 0.01 285);");
    expect(out).toContain("--color-fg-3: oklch(45% 0.01 285);");
    // Nothing else moved.
    expect(out.split("\n").length).toBe(css.split("\n").length);
  });
});

describe("Craft Lab Save", () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  function git(cwd: string, ...args: string[]) {
    return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, encoding: "utf8" }).trim();
  }

  function repo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "craft-lab-repo-"));
    dirs.push(dir);
    git(dir, "init", "-q", "-b", "main");
    fs.mkdirSync(path.join(dir, path.dirname(STYLES_PATH)), { recursive: true });
    fs.mkdirSync(path.join(dir, path.dirname(HAPTICS_PATH)), { recursive: true });
    fs.writeFileSync(path.join(dir, STYLES_PATH), CSS);
    fs.writeFileSync(path.join(dir, HAPTICS_PATH), '{\n  "send": "light"\n}\n');
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "init");
    return dir;
  }

  it("commits on a new branch in a throwaway worktree and leaves the checkout alone", async () => {
    const dir = repo();
    const head = git(dir, "rev-parse", "HEAD");
    let published: { cwd: string; title: string; body: string } | null = null;
    const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@example.com" };
    const result = await saveCraftTokens({
      repoDir: dir,
      base: "main",
      now: new Date("2026-12-11T15:30:00Z"),
      save: { colors: [{ theme: "dark", name: "--color-fg-3", value: "oklch(70% 0.01 285)" }], haptics: { send: "medium" } },
      runCmd: async (bin, args, cwd) => {
        try {
          return { exitCode: 0, stdout: execFileSync(bin, args, { cwd, env, encoding: "utf8" }), stderr: "" };
        } catch (err) {
          const e = err as { status?: number; stderr?: string };
          return { exitCode: e.status ?? 1, stdout: "", stderr: String(e.stderr ?? "") };
        }
      },
      publish: async (cwd, title, body) => {
        published = { cwd, title, body };
        // The branch exists with the commit while publishing.
        expect(fs.readFileSync(path.join(cwd, STYLES_PATH), "utf8")).toContain("--color-fg-3: oklch(70% 0.01 285);");
        expect(git(cwd, "log", "-1", "--pretty=%s")).toBe("style(web): Craft Lab tuning");
        return { url: "https://github.com/example/pull/1" };
      }
    });
    expect(result).toMatchObject({ branch: "style/craft-lab-20261211-153000", url: "https://github.com/example/pull/1" });
    expect(published!.body).toContain("`--color-fg-3` (dark) → `oklch(70% 0.01 285)`");
    expect(published!.body).toContain("haptic `send` → `medium`");
    // The live checkout: same commit, same files, no leftover worktree or branch.
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "worktree", "list").split("\n")).toHaveLength(1);
    expect(git(dir, "branch", "--list", "style/*")).toBe("");
  });

  it("refuses an empty save", async () => {
    await expect(saveCraftTokens({ repoDir: "/nowhere", save: {}, publish: async () => ({ url: null }) })).rejects.toThrow(/Nothing/);
  });
});

describe("POST /api/craft/save", () => {
  it("validates, then hands the save to the hub with its own repo", async () => {
    const hubDir = fs.mkdtempSync(path.join(os.tmpdir(), "craft-lab-hub-"));
    const calls: Array<{ repoDir: string; save: unknown }> = [];
    const { app, db } = createAppServer({
      adapters: [],
      hubDir,
      brainDir: path.join(hubDir, "brain"),
      getRemoteAddress: () => "127.0.0.1",
      craftLabSave: async (opts) => {
        calls.push({ repoDir: opts.repoDir, save: opts.save });
        return { branch: "style/craft-lab-x", url: "https://github.com/example/pull/2", changes: [] };
      }
    });
    const post = (body: unknown) =>
      app.fetch(
        new Request("http://127.0.0.1:3001/api/craft/save", {
          method: "POST",
          headers: { "content-type": "application/json", host: "127.0.0.1:3001" },
          body: JSON.stringify(body)
        })
      );
    try {
      expect((await post({ colors: [{ theme: "dark", name: "--color-fg", value: "red" }] })).status).toBe(400);
      expect(calls).toHaveLength(0);
      const ok = await post({ motion: { "--press-scale": "0.96" } });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ url: "https://github.com/example/pull/2" });
      expect(calls).toEqual([{ repoDir: path.resolve(hubDir), save: { motion: { "--press-scale": "0.96" } } }]);
    } finally {
      db.close();
      fs.rmSync(hubDir, { recursive: true, force: true });
    }
  });
});

describe("POST /api/findings/craft-note (ADR 0048 A7)", () => {
  it("saves the PNG and files a craft finding for Luka, listed by ?invariant=craft", async () => {
    const hubDir = fs.mkdtempSync(path.join(os.tmpdir(), "craft-note-hub-"));
    const { app, db } = createAppServer({ adapters: [], hubDir, brainDir: path.join(hubDir, "brain"), getRemoteAddress: () => "127.0.0.1" });
    const call = (pathname: string, body?: unknown) =>
      app.fetch(
        new Request(`http://127.0.0.1:3001${pathname}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { "content-type": "application/json", host: "127.0.0.1:3001" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
      );
    // A 1×1 PNG.
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    try {
      const res = await call("/api/findings/craft-note", {
        note: "Too much padding above the send button",
        route: "/thread",
        component: 'composer > button "Send"',
        view: "Hub / Login form",
        width: 390,
        theme: "dark",
        rect: { x: 10, y: 700, width: 44, height: 44 },
        image: png
      });
      expect(res.status).toBe(201);
      const out = (await res.json()) as { finding: { id: number; title: string; status: string }; screenshot: string };
      expect(out.finding.title).toBe('composer > button "Send": Too much padding above the send button');
      expect(out.finding.status).toBe("needs-luka");
      expect(fs.existsSync(path.join(hubDir, out.screenshot))).toBe(true);
      const shot = await call(`/api/craft-notes/${path.basename(out.screenshot)}`);
      expect(shot.headers.get("content-type")).toBe("image/png");
      const listed = (await (await call("/api/findings?invariant=craft")).json()) as { findings: Array<{ id: number }> };
      expect(listed.findings.map((f) => f.id)).toEqual([out.finding.id]);
      expect((await call("/api/findings/craft-note", { note: "x", route: "/", component: "a" })).status).toBe(400);
      expect((await call("/api/findings/craft-note", { note: "Fine note", route: "/", component: "a", image: "data:image/png;base64,AAAA" })).status).toBe(400);
    } finally {
      db.close();
      fs.rmSync(hubDir, { recursive: true, force: true });
    }
  });
});
