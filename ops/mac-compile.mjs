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

/**
 * The identity both Mac apps are signed with. A stable one keeps the Microphone and
 * Accessibility grants across rebuilds; ad-hoc signing asks again every time.
 */
export function pickSigningIdentity() {
  try {
    const out = execFileSync("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"], {
      encoding: "utf8"
    });
    const localCert = out.match(/"(Luka Hub Local Signing)"/)?.[1];
    if (localCert) return { identity: localCert, label: localCert };
    const appleDev = out.match(/"(Apple Development: [^"]+)"/)?.[1];
    if (appleDev) return { identity: appleDev, label: appleDev };
  } catch {
    // Fall back to ad-hoc signing when Keychain is locked or unavailable.
  }
  return { identity: "-", label: "ad-hoc (-)" };
}
