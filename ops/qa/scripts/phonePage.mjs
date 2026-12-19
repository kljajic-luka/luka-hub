/* global console, fetch */
/**
 * What the phone-width Chromium checks share (`type-scale.mjs`, `theme-switch.mjs`): a throwaway
 * hub on sample data with fake engine commands first in PATH, a Chromium page, and one way to
 * end with PASS, FAIL or a measurement.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { cleanGitEnv, liveHub } from "../changes/live.mjs";
import { ensureBuild } from "../hub.mjs";

/** Fake `claude`, `codex`, `agy` and `grok` first in PATH: nothing real can run, whatever the hub looks up. */
export function fakeEngines(dir) {
  const bin = path.join(dir, "fakebin");
  fs.mkdirSync(bin, { recursive: true });
  for (const tool of ["claude", "codex", "agy", "grok"]) {
    fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\necho "${tool}: not logged in" >&2\nexit 1\n`, { mode: 0o755 });
  }
  process.env.PATH = `${bin}:${process.env.PATH}`;
}

/**
 * Runs `body` against a fresh hub and page. `web` is another web build to serve (a before);
 * without it this checkout's build is made fresh. The hub and Chromium always stop.
 */
export async function withPhonePage({ name, out, web }, body) {
  fs.mkdirSync(out, { recursive: true });
  if (!web) console.log(`${name}: web build ${ensureBuild(out)}`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `luka-hub-${name}-hub-`));
  cleanGitEnv();
  fakeEngines(scratch);
  const hub = await liveHub(scratch, web ? { webDist: web } : {});
  const { threads } = await (await fetch(`${hub.base}/api/threads`)).json();
  const byTitle = (title) => threads.find((t) => t.title === title) ?? (() => { throw new Error(`No sample thread "${title}"`); })();
  let chrome;
  try {
    const launched = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
    const browser = await connect(launched.wsUrl);
    const page = await browser.page();
    return await body({ hub, page, byTitle });
  } finally {
    chrome?.kill("SIGKILL");
    hub.stop();
  }
}

/**
 * The command line: `--out` and `--web` (paths), `--measure`, and the script's own options.
 * `own` maps an option to `true` (a switch), `"list"` (comma-separated) or `"value"`.
 */
export function parseOptions(argv, defaults, own = {}) {
  const o = { out: null, web: null, measure: false, ...defaults };
  const key = (flag) => flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--out" || a === "--web") o[key(a)] = path.resolve(argv[(i += 1)]);
    else if (a === "--measure") o.measure = true;
    else if (own[a] === true) o[key(a)] = true;
    else if (own[a] === "list") o[key(a)] = argv[(i += 1)].split(",");
    else if (own[a] === "value") o[key(a)] = argv[(i += 1)];
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

/** Prints the findings and the verdict; the process's exit code. */
export function verdict(name, failures, measure) {
  if (failures.length) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    if (!measure) {
      console.log(`${name}: FAIL`);
      return 1;
    }
  }
  console.log(measure ? `${name}: measured` : `${name}: PASS`);
  return 0;
}

export function run(main) {
  main().then((code) => process.exit(code), (err) => { console.error(err.stack ?? err.message); process.exit(1); });
}
