/**
 * Files whose contents the hub never opens (ADR 0058). The same pattern as `PROTECTED` in
 * `apps/server/changes/freeze.py`; `test/protectedPaths.test.ts` keeps the two in step.
 */
export const PROTECTED_PATTERN = String.raw`(^|/)(\.env[^/]*|\.git|\.hub|private|\.ssh|\.aws|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials[^/]*|secrets?[^/]*|[^/]*\.(pem|key|p12|pfx))(/|$)`;

/** The word every view shows in place of a protected file's lines. */
export const PROTECTED_LABEL = "Protected";

// "u" folds case the way Python's re.I does, so "ſecrets" is caught here too.
const PROTECTED = new RegExp(PROTECTED_PATTERN, "iu");

export function isProtectedPath(relPath: string): boolean {
  // Python also matches "İ" and "ı" as "i".
  return PROTECTED.test(relPath.replace(/[İı]/g, "i"));
}
