Checkout watch fix (ADR 0058): a worktree removed and added again at the same path gets a new watch, even when Linux reuses the folder's inode number. Today the old watch comes back and CI fails now and then. Opus 5.5 medium.

Session title: Changes · Replaced folder watch
Section: none (one-off)

Start from a fresh `origin/main` in a worktree. Read ADR 0058 (slice 4), `apps/server/src/checkoutWatch.ts` (`checkoutKey`, `CheckoutWatches.get`) and `apps/server/test/liveChanges.test.ts` ("gives a replaced folder a new watch").

The bug: `checkoutKey` names a folder by `dev:ino`. When a worktree is removed, its watch stays in `CheckoutWatches.open` until it stops. On ext4, `git worktree add` at the same path can get the same inode number, so `get` returns the old watch with the old mark. APFS does not reuse inode numbers that quickly, so the Mac never shows it. Seen in CI on PR #376 (`expected '5cd9be04:0' not to be '5cd9be04:0'`).

1. Reproduce without Linux. Add a test seam, such as a `key` option in `WatchOptions` or a key function the test passes in, that returns the same key for the old and new folder. The existing test must fail with it.
2. Fix it so that a replaced folder never reuses a watch. Choose one:
   - When `get` finds the folder gone, stop and drop any watch that was open for that path.
   - Add something to the identity that changes when the folder is replaced. `birthtimeNs` is one candidate, but it is 0 on some Linux file systems, so the test seam must cover that case too.
   Keep one shared watch for the same folder reached through different paths (symlinks, realpath).
3. Proof: the planted test fails before the fix and passes after it. The full `liveChanges` and `changeHistory` files pass.
4. Stop here if the fix would change how many watches are open in normal use (`stats()`), or would need a second key map. Report it instead.

When it lands, delete this file.
