# Use Luka Hub from your iPhone

Your MacBook runs the hub. Your iPhone opens it over **Tailscale**, a free private network that only your own devices are on. Nothing is put on the public internet. (ADR 0020)

You do 5 short things. `npm run setup:phone` does the rest and checks everything.

## One-time setup

**1. Install Tailscale on the Mac (2 min)**
Mac App Store → search **Tailscale** → Get. Open it, click the menu bar icon → **Log in**. Use the account you want to keep (Google, Apple, GitHub or Microsoft). Allow the VPN configuration when macOS asks.

**2. Install Tailscale on the iPhone (2 min)**
App Store → **Tailscale** → sign in with **the same account** → allow the VPN configuration. Leave it switched on.

**3. Let Claude do the setup (1 command)**
In the hub repo on the Mac:

```bash
npm run setup:phone
```

It:
- finds your Tailscale login and lets only that login into the hub (`.hub/mac-app.env`, never committed)
- turns on `tailscale serve`, which gives your Mac a private HTTPS address like `https://<your-mac>.<tailnet>.ts.net`
- the first time, Tailscale may print a link to **enable HTTPS certificates**: open it, click **Enable**, and the command carries on
- checks the charger, keep-awake, the hub, and the phone address end to end, then copies the address to your clipboard

**4. Restart Luka Hub once**
When no agent is running: **⌘Q** Luka Hub, then open it again from Applications. This starts the new version (keep-awake + Tailscale login). Then check:

```bash
npm run setup:phone -- --check
```

Every line should be ✓.

**5. Add it to the iPhone home screen**
On the iPhone, in **Safari**, open the phone address (it is on your clipboard; with the same Apple ID you can paste it on the iPhone). Tap **Share → Add to Home Screen**. From now on it opens like an app, mic included.

## Every day

- MacBook: **plugged in, lid open**, Luka Hub open. Closing the window (red ●) is fine: the hub keeps running. The screen can turn off on its own; the Mac stays awake.
- **⌘Q** on Luka Hub stops the hub, and the phone can no longer reach it.
- iPhone: Tailscale switched on, then tap the Luka Hub icon. Brainstorm, chat, voice, review diffs: everything works as on the Mac.
- After you restart the Mac, open Luka Hub yourself (it does not auto-start). Tailscale starts on its own.

## If something is off

Run `npm run setup:phone -- --check` on the Mac. Each ✗ or ! line says what to do.

| Phone shows | Likely cause | Fix |
|---|---|---|
| "Safari can't open the page" | Tailscale off on the phone, or the Mac is asleep or Luka Hub is closed | Turn Tailscale on; on the Mac open Luka Hub, plug in, lid open |
| "Unauthorized" | The phone's Tailscale is signed in with another account, or Luka Hub wasn't restarted after setup | Same account on both; ⌘Q and reopen Luka Hub |
| Mic button does nothing | Opened over `http://` or an IP address | Use the `https://….ts.net` address |

## Safety, checked

- The hub only listens on `127.0.0.1`; your Wi-Fi neighbours can't reach it. Only Tailscale's private link forwards to it.
- Through that link, the hub admits only your own Tailscale login. Anyone else gets 401, even someone on your tailnet.
- Tailscale Funnel (public internet) stays off; the check warns if it is ever on.
- The Mac app window itself needs no login: programs on your own Mac are trusted, as before. If you later want a hard lock against other local programs, set `HUB_TOKEN` (ADR 0006); then both the Mac app and the phone ask for the token once.
- Agents still never push to GitHub (ADR 0006/0007); that's unchanged.
