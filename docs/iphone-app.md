# Luka Hub iPhone app

A small SwiftUI app (`apps/ios`) that shows the hub in a web view and adds a **native recorder that keeps going while the iPhone is locked** (ADR 0022). Everything else is the normal hub page, through Tailscale as in [phone-access.md](phone-access.md).

## What you get

- The hub at `https://lukas-macbook-air.tail4850c4.ts.net` (change it in Settings). Tailscale on the iPhone handles the sign-in, so the app stores no tokens.
- Tap the mic: a start chime, then the app records an m4a (AirPods or the iPhone mic) for up to 30 minutes, locked or not. Calls and Siri pause it and it resumes afterwards.
- A **Live Activity** on the lock screen and in the Dynamic Island with the timer and a **Stop** button, so you can stop without unlocking. A stop chime confirms it.
- Unlock and the page copies the recording into its saved recordings, transcribes it and puts the text in the composer. The app deletes its copy only after the page has saved it, or after the text is in the composer. Nothing is sent until you press Send.
- Pocket mode is hidden in the app (not needed). In Safari or the home-screen web app, voice works exactly as before.

## Install (free Apple ID)

Needs the Mac with Xcode 27.2 and the iPhone on a cable (or the same Wi‑Fi after the first install).

1. On the iPhone: **Settings → Privacy & Security → Developer Mode → On** (restarts the phone; only once).
2. On the Mac, open the project:
   ```bash
   open apps/ios/LukaHub.xcodeproj
   ```
3. Xcode → **Settings → Accounts**: add your personal Apple ID (not a work one). It shows as a "Personal Team" (team `T6C984AD64`, already set in `project.yml`).
4. Pick your iPhone as the run destination at the top, scheme **LukaHub**, and press **Run** (⌘R). Xcode signs both targets (the app and its Live Activity widget) automatically.
5. First run only: on the iPhone, **Settings → General → VPN & Device Management → Apple Development: … → Trust**. Run again.
6. Allow the microphone when asked, and **Always Allow** Live Activities when the lock screen asks.

### Every 7 days

A free Apple ID signs apps for 7 days. When the app stops opening ("no longer available"), plug in the phone and press **Run** in Xcode again. Your recordings and settings stay. Settings → **Details** shows when the signature expires. Free accounts can have at most 3 such apps on the phone at once.

## Using it

- **Home, Thread and Projects** (Calm UI): the bar at the bottom. Tap to slide between them; swipe from the left edge of a thread to go back where it came from. Turning the phone keeps them. `defaults write com.kljajicluka.lukahub webNav -bool YES` turns the bar off and brings back the page's own Projects button.
- **Settings:** the gear on Home, the **Settings** button on the "Can't reach the hub" screen, or a two-finger long press anywhere (0.8 s). Change the hub address, reload, see the microphone in use and how many voice notes are still saved on the phone.
- **Can't reach the hub:** Tailscale must be on (VPN icon) and the Mac awake with the hub running.
- **A note didn't transcribe** (hub down, no speech): it stays in the mic's saved list (badge on the mic) with **Transcribe** and **Delete**, as in ADR 0021.

## For development

- The Xcode project is generated from `apps/ios/project.yml` with XcodeGen. After changing that file:
  ```bash
  cd apps/ios && xcodegen generate
  ```
- Simulator build (no signing):
  ```bash
  xcodebuild -project apps/ios/LukaHub.xcodeproj -scheme LukaHub -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17' build
  ```
- Point a Simulator at a local hub: `xcrun simctl spawn booted defaults write com.kljajicluka.lukahub hubURL http://127.0.0.1:3001`.
- Debug the page: Safari → **Develop → (Simulator or iPhone) → Luka Hub** (debug builds only).
- Native logs: `xcrun simctl spawn booted log stream --predicate 'subsystem == "com.kljajicluka.lukahub"'` (every bridge command except `status`/`read`, plus Live Activity errors).
- The bridge (`window.webkit.messageHandlers.lukaVoice`) is documented in `apps/ios/LukaHub/VoiceBridge.swift`; the page side is `apps/web/src/utils/nativeVoice.ts`.
- The composer bar (ADR 0048 F4) talks to the page through `lukaApp` (`composer`, `composerText`, `composerFocus`) and `window.__lukaComposer`; the page side is `apps/web/src/utils/nativeComposer.ts`.
- Simulator tests, against a throwaway hub with sample data (never the live hub or a real phone):
  ```bash
  node ops/qa/iphone-sim.mjs            # every UI test, screenshots in a temp folder (--out to choose)
  node ops/qa/iphone-sim.mjs --unit     # unit tests only
  ```
  It creates its own simulator ("LukaHub-QA") unless `--device` names one, and allows plain http to this Mac in the scratch build only.
- Native sheets (ADR 0048 F5): the page opens a child window (`about:blank#luka-sheet`) that the app shows in a sheet; `{cmd: "sheet"}` and `window.__lukaSheet`. The page side is `apps/web/src/utils/nativeSheet.ts`. `defaults write com.kljajicluka.lukahub webSheets -bool YES` (or `webComposer`) keeps the page's own sheets (or composer).
