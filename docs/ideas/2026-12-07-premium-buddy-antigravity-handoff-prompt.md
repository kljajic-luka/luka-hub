# Handoff: finish the composer-edge buddy and premium feel (for Antigravity)

- Date: 2026-12-07
- From: Claude Code (session that built it), for Antigravity to continue
- Original brief: `docs/ideas/2026-12-07-premium-feel-and-composer-buddy-prompt.md`
- Decision record: `docs/adr/0023-composer-edge-buddy-and-premium-feel.md`

Copy everything below the line into Antigravity as the kickoff prompt.

---

You are picking up nearly finished work on Luka's personal hub (`luka-ai-hub`). Claude Code built it. Your job is to **finish, verify and polish it until it is exactly what Luka asked for, then ship it as PRs**. Read `AGENTS.md`, `docs/adr/0023-composer-edge-buddy-and-premium-feel.md` and the original brief `docs/ideas/2026-12-07-premium-feel-and-composer-buddy-prompt.md` before you touch anything. ADR 0023 is the source of truth for what "the way we wanted" means.

## Where the work is

- **Worktree:** `/Users/luka/Desktop/luka-ai-hub/.claude/worktrees/premium-buddy-c6ccc0`. Work only here.
- **Branch:** `feat/composer-buddy`, cut from `feat/iphone-app` at `fd73c80`. Nothing is pushed yet: neither `feat/composer-buddy` nor `feat/iphone-app` is on GitHub.
- **Main checkout** `/Users/luka/Desktop/luka-ai-hub` is on `feat/native-mac-app` with Luka's **uncommitted** work. Never touch its sources or git state. You may only copy built `dist` folders into it at go-live.

Commits on the branch (oldest first):

| Commit | What |
|---|---|
| `1527b4d` | `buddyVerbs.ts`: step kinds, verb pools, no-repeat shuffle bag (39 tests) |
| `1f610ad` | `haptics.ts`: `lukaApp` bridge helper, no-op outside the iPhone app |
| `ac869c1` | `LivingBuddy.tsx`: buddy on the composer edge (walk, nap, hop, wobble, wave, pill, tap/long-press card) |
| `b9ad0d3` | ADR 0023 |
| `b5c95ea` | `SheetGrabber` + `sheetDrag.ts`: swipe down to close every phone sheet |
| `bdc563c` | Premium pass: press feedback, 44 pt touch targets, menu/tab selection haptics, Reduce Motion cross-fades, Inspector tab counts on one line |
| `f784577` | `pullToRefresh.ts`: pull to refresh on the thread list (touch only, top only) |
| `f1e8606` | iPhone: `AppBridge.swift` (`lukaApp`: haptics + theme), Haptics switch in Settings, `HubBackground` launch colour, status bar follows page theme, web view shrinks above the keyboard |
| `de081de` | Mac: transparent title bar with no separator, window and splash follow page theme (saved for next launch), Shift+Cmd+R reload ignoring cache |

Checks at `de081de`: `npm run typecheck` OK, `npm run lint` OK, `npm test` 343/343, `npm run build` OK, iOS simulator `xcodebuild` OK.

## What is already live

- **Mac:** the web bundle from this branch is deployed into the main checkout's `apps/web/dist` (server and core dist were byte-identical, so unchanged). `/Applications/Luka Hub.app` was replaced by a build of this branch's `main.swift` with `LukaHubRepoRoot` set to `/Users/luka/Desktop/luka-ai-hub` and re-signed ad hoc. Both `http://127.0.0.1:3001` and `https://lukas-macbook-air.tail4850c4.ts.net` answered 200 afterwards, serving `assets/index-GIzAA_LY.js`.
- **Backup of what was live before:** `/private/tmp/claude-501/s/390602560403/scratchpad/live-backup/` (the three dist folders plus the old `Luka Hub.app`). That is a temp folder and may be cleared. **First thing:** copy it somewhere durable outside the repo (for example `~/luka-hub-backups/2026-12-07-pre-premium/`) and tell Luka where it is.
- **Note:** the main checkout's `apps/mac/Sources/main.swift` is the old one. If anyone runs `npm run build:mac` from the main checkout before this branch merges, the Mac theme/title-bar work disappears from the installed app. Say so in the PR and in `STATE.md`.
- **iPhone:** **not** installed on Luka's phone yet. Only the iPhone 17 Simulator has it.

## What was verified, and how

- Desktop 1440 px, dark and light, with real Claude runs in a scratch hub. The pill named the real steps ("Noodling…", "Fiddling…", "Counting brackets…", "Tidying the desk…"), faded after about 3.6 s, and done showed "Ta-da · Save what we learned?". The buddy walks during runs and naps at the left when idle.
- Mobile 375 px, dark and light: the buddy naps, walks with a timer, and tap opens the What's happening bottom sheet.
- Reduce Motion, JS side only (with `matchMedia` patched): no walking, no transition, no bob; verbs still update. The **CSS** Reduce Motion branch (160 ms pill cross-fades, sheet cross-fades) was only reviewed by reading the code.
- Swipe to close a sheet: works with JS-dispatched pointer events. A real drag in the browser tool did **not** close it. `onLostPointerCapture` was added since, and that fix is not re-verified.
- Pull to refresh: verified with synthetic touch events at 375 px. The indicator follows, holds through re-renders, spins on release, and refetches workspaces and threads. In the Simulator, a `touch_path` pull showed no visible effect, so it is **not** confirmed on a real touch.
- iPhone 17 Simulator: the app loads the hub, the buddy sits on the composer, the composer sits right above the keyboard with no page jump, and the status bar flips to white text when the hub switches to dark.
- Mac app: **compiled only.** The screenshot check was interrupted, so the title bar, light/dark following, splash colour, Shift+Cmd+R and the remembered window frame are all unverified.

## Your tasks, in order

1. **Secure the backup** (see above).
2. **Verify the Mac app for real.** Open Luka Hub and check, with screenshots:
   - the title bar blends into the page in dark **and** light (toggle the hub's theme; in light, compare the title bar against the sidebar colour `#f6f6f4` and the canvas `#fbfbfa`);
   - after quitting in light theme, the next launch opens light, with no dark flash on the splash;
   - Cmd+R and Shift+Cmd+R both work;
   - the window keeps its size and position across relaunch;
   - dragging by the title bar works.

   Fix anything off in `apps/mac/Sources/main.swift` and rebuild **into a scratch folder** with `node ops/build-mac-app.mjs --skip-web --out <scratch>`. Running `npm run build:mac` from the worktree would point the installed app at the worktree. Then:
   1. set `LukaHubRepoRoot` to `/Users/luka/Desktop/luka-ai-hub` with PlistBuddy;
   2. `codesign --force --deep --sign -`;
   3. quit, swap and reopen exactly as below.
3. **Real-touch checks in the iPhone 17 Simulator.** The scratch hub is set up in `.claude/launch.json` as `hub-scratch`, on port 3177 with scratch `HUB_DIR`/`BRAIN_DIR`. It is untracked; never commit it, and never point anything at the live `.hub/`. The Simulator app currently has `hubURL` overridden to `http://127.0.0.1:3177`.
   - Swipe down on every sheet's grabber: What's happening, Inspector, Command palette, Diff, Mascot Lab, Capture, Distill, Decision history. Each closes on a long drag or a flick and springs back on a nudge.
   - Pull to refresh on the thread list (open it with "Open companies and threads"). It triggers only from the top and never while the list is scrolled.
   - Turn on Settings > Accessibility > Motion > Reduce Motion in the Simulator and confirm: no walking, pills cross-fade, sheets cross-fade.
   - Toggle the app's Haptics switch (two-finger long press opens Settings) and confirm it persists.
   - When done, clear the override: `xcrun simctl spawn <udid> defaults delete com.kljajicluka.lukahub hubURL`.
4. **Score every touched screen with the premium-ui rubric.** Read MaliRitam's `premium-ui` and `swiftui-pro` skills (read-only, in `~/Desktop/MaliRitam/.agents/skills/`). Score these screens: composer with buddy (run, done, error, waiting), What's happening sheet, phone sheets, thread list, Inspector, iPhone shell, Mac shell. Use the eight dimensions (Motion, Haptics, Typography, Color, Icons, Mascot, Copy, Accessibility); each must score at least 4. Anything under 4 gets another pass, then a re-score. Check light and dark, 1440 px and 375 px, and Reduce Motion on and off. Watch the Anti-AI checklist: no generic gradients, no emoji, no filler copy.
5. **Install on Luka's iPhone** over the cable:
   1. Run `xcrun devicectl list devices` and pick the device named "luka".
   2. Build for the device with team `T6C984AD64` and `-allowProvisioningUpdates`.
   3. Install with `xcrun devicectl device install app --device <id> <path to Luka Hub.app>`, then launch it.
   4. Confirm it is running with `xcrun devicectl device info processes`.

   If signing fails, report the exact error and do not change signing settings blindly. Haptics can only be felt on the device: say plainly that you could not verify the feel yourself.
6. **Re-deploy the Mac if anything web-side changed.**
   1. `npm run build`.
   2. `cmp` or `diff -rq` the main checkout's dist folders against yours.
   3. Copy with `rsync -a --delete` into `apps/web/dist`, `apps/server/dist` and `packages/core/dist` of the main checkout.
   4. Check `curl --max-time 5 http://127.0.0.1:3001/api/runs/active` shows no active runs.
   5. `osascript -e 'quit app "Luka Hub"'`, then `open -a "/Applications/Luka Hub.app"`.
   6. Confirm both URLs answer 200.
7. **Update ADR 0023.** Its How section doesn't yet mention swipe-to-close sheets, pull to refresh, the `theme` command on `lukaApp`/`lukaMac`, or the keyboard-aware web view. Add them in a short amendment.
8. **Ask Luka ONE question before pushing.** Use a multiple-choice question with the recommended option first: "Push `feat/iphone-app` too and stack the PRs on it (Recommended), or wait?" Then push and open the PRs only as he answers.
   - Suggested stack:
     - `feat/composer-buddy-core` at `b9ad0d3` (verbs, haptics helper, buddy, ADR);
     - `feat/premium-web` at `f784577`;
     - `feat/native-shells` at the final tip.
   - Each PR targets the one below it, and the bottom one targets `feat/iphone-app`.
   - Use the template in `.github/`. Put the screenshots and rubric scores in each body, which ends with "🤖 Generated with [Claude Code](https://claude.com/claude-code)" for the commits Claude made (add your own attribution line for yours).
9. **Update `STATE.md`** in its four sections (Done, In flight, Next, Open questions) and commit it.
10. **Clean up:** stop the scratch hub on port 3177, and reset any browser viewport emulation.

## Rules (from AGENTS.md and this repo's setup)

- **Git and GitHub**
  - Never commit on `main`, push `main`, force-push or merge. Merging is Luka's call.
  - Use small Conventional Commits (`feat(web): ...`, `fix(ios): ...`), and stage files by name: no `git add -A` or `git add .`. No Co-Authored-By trailers.
  - Before each commit, run the tests for what you changed by name (`npx vitest run apps/web/test/<file>.test.ts`). `vitest related` finds nothing inside `.claude/` worktrees. If no test covers the change, add a `[ REASON ] <what you verified instead>` line to the commit message.
  - Before pushing, run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `xcodebuild -project apps/ios/LukaHub.xcodeproj -scheme LukaHub -sdk iphonesimulator build`.
  - Use `gh` as `kljajic-luka` on `github.com/kljajic-luka/luka-hub`, with Luka's personal git identity. Never use HireAI or NebCore credentials.
- **Never commit:** `.env`, `.hub/`, `.claude/launch.json` or any real keys.
- **iOS project files**
  - If you add Swift files, regenerate with `cd apps/ios && xcodegen generate`.
  - Then revert the unrelated scheme churn: `git checkout -- apps/ios/LukaHub.xcodeproj/xcshareddata/xcschemes/LukaHub.xcscheme`.
- **Decisions:** any real decision goes to Luka as a multiple-choice question, recommended option first. Don't decide for him.
- **Writing:** no em or en dashes in prose you write. Keep the buddy's voice short, warm and blame-free.
- **Known traps**
  - The eslint config has no react-hooks plugin, so don't add `eslint-disable react-hooks/...` comments.
  - `usePullToRefresh` must keep its listeners keyed on `enabled`, not the callback. The parent re-renders often, and re-attaching mid-gesture drops the touch.
  - The injected theme scripts must stay guarded to pages that set `data-theme`. Otherwise the Mac splash flips the saved theme to dark.

## Done means

Your final report leads with:
1. the PR links (or exactly what is pushed or unpushed and why);
2. what is live on the Mac and the iPhone;
3. what you verified, with screenshots and rubric scores;
4. what you could not verify (haptics feel on the device at minimum).

`STATE.md` is updated and committed.
