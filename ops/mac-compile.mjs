import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Compiles every Swift file of the Mac app (`apps/mac/Sources`) into one binary. */
export function compileMacApp(repoRoot, out) {
  const dir = path.join(repoRoot, "apps", "mac", "Sources");
  const sources = fs.readdirSync(dir).filter((f) => f.endsWith(".swift")).sort().map((f) => path.join(dir, f));
  const frameworks = ["Cocoa", "WebKit", "IOKit", "UserNotifications"].flatMap((f) => ["-framework", f]);
  execFileSync("/usr/bin/swiftc", ["-O", "-whole-module-optimization", ...frameworks, ...sources, "-o", out], { stdio: "inherit" });
}
