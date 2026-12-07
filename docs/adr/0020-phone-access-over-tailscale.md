# 0020. Phone access to the Mac app over Tailscale

- Date: 2026-12-07
- Status: Accepted
- Deciders: Luka (4 interactive answers), Claude Code

## Context

Luka Hub now runs as `Luka Hub.app` on the MacBook (ADR 0019). Luka wants to brainstorm and drive agents from his iPhone while the MacBook runs, with the setup done for him and everything checked first. Checking this Mac found three blockers: Tailscale was not installed, the Mac idle-sleeps after one minute, and setting `TAILSCALE_ALLOWED_USER` ended open mode for direct local clients, so the Mac app's own window (`http://127.0.0.1:3001`) would have been locked out with 401.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Phone path | **Tailscale Serve** (as ADR 0007): `tailscale serve --bg http://127.0.0.1:3001`, tailnet-only HTTPS on `https://<mac>.<tailnet>.ts.net`, installed on the iPhone as a home-screen web app. No Funnel, no LAN binding. |
| 2 | Keep awake | **While Luka Hub.app is open**: the app holds an IOKit `PreventUserIdleSystemSleep` assertion from launch until quit. The display may sleep; closing the lid still sleeps the Mac. No `pmset` changes, no sudo. |
| 3 | Who gets in | **Luka's Tailscale login only** (`TAILSCALE_ALLOWED_USER` in `.hub/mac-app.env`), no `HUB_TOKEN`. Without `HUB_TOKEN`, direct local clients (loopback socket, loopback Host, no proxy headers) stay open even with a Tailscale user set; proxied requests must match the user. With `HUB_TOKEN` set, every client needs the token or the Tailscale identity. |
| 4 | Auto-start | **No.** Luka opens Luka Hub himself after a restart; Tailscale auto-starts on its own. |

## Rationale for 3

The existing startup warning already says that without `HUB_TOKEN` a local process can forge the `tailscale serve` markers, so refusing direct local clients added no protection against local processes and only broke the Mac app. Requests that arrive through `tailscale serve` never take the open path (`looksProxied`).

## Consequences

- `npm run setup:phone` (`ops/setup-phone-access.mjs`) writes the allowed user, turns on Serve, and checks power, keep-awake, local access, the phone URL end to end, Funnel and the listen address; `--check` changes nothing. Guide: `docs/phone-access.md`.
- The MacBook must stay plugged in with the lid open; ⌘Q on Luka Hub ends phone access.
- `ops/build-mac-app.mjs` links IOKit.
