// Vitest `setupFiles` entry (vitest.config.ts): a temporary home and no hub
// session variables in every test file. See ops/qa/testEnv.mjs.
import { rmSync } from "node:fs";
import { afterAll } from "vitest";
import { scrubSessionEnv, useTempHome } from "./testEnv.mjs";

scrubSessionEnv();
const home = useTempHome();

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});
