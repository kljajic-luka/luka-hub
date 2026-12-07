import { timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";

export interface AuthConfig {
  tailscaleAllowedUser?: string;
  trustTailscaleHeader?: boolean;
  hubToken?: string;
}

export interface AuthIdentity {
  authenticated: boolean;
  authMethod: "tailscale" | "token" | "open";
  user?: string;
}

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * Returns true only for loopback socket addresses (safe boundary for `tailscale serve` headers).
 */
export function isLoopbackAddress(remoteAddress?: string): boolean {
  if (!remoteAddress) return false;
  return LOOPBACK_ADDRESSES.has(remoteAddress.trim());
}

/**
 * Extracts the lowercase hostname (no port, no IPv6 brackets) from a Host header value.
 */
export function parseHostHeader(hostHeader?: string | null): string | undefined {
  const raw = hostHeader?.trim().toLowerCase();
  if (!raw) return undefined;
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    return end > 1 ? raw.slice(1, end) : undefined;
  }
  const colon = raw.indexOf(":");
  return colon >= 0 ? raw.slice(0, colon) : raw;
}

export function isLoopbackHostname(hostname?: string): boolean {
  if (!hostname) return false;
  return LOOPBACK_HOSTNAMES.has(hostname.replace(/^\[|\]$/g, "").toLowerCase());
}

/**
 * Host allowlist that defeats DNS rebinding: loopback names, Tailscale MagicDNS
 * (`*.ts.net`), and any extra `HUB_ALLOWED_HOSTS` entries (exact, or `.suffix`).
 */
export function isAllowedHostname(hostname: string | undefined, extraHosts: readonly string[] = []): boolean {
  if (!hostname) return false;
  const host = hostname.toLowerCase();
  if (isLoopbackHostname(host)) return true;
  if (host.endsWith(".ts.net")) return true;
  return extraHosts.some((entry) => {
    const e = entry.trim().toLowerCase();
    if (!e) return false;
    return e.startsWith(".") ? host.endsWith(e) : host === e;
  });
}

/**
 * Blocks browser-driven cross-site requests (CSRF) and DNS-rebinding attacks
 * against the local hub. Returns a rejection reason, or null when allowed.
 * Non-browser clients (curl, tests) send no Origin/Sec-Fetch-Site and pass.
 */
export function checkRequestOrigin(headers: Headers, extraHosts: readonly string[] = []): string | null {
  const host = parseHostHeader(headers.get("host"));
  if (!isAllowedHostname(host, extraHosts)) {
    return `Host "${host ?? ""}" is not allowed (set HUB_ALLOWED_HOSTS to add one)`;
  }

  const fetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return "Cross-site request blocked";
  }

  const origin = headers.get("origin")?.trim();
  if (origin) {
    if (origin === "null") return "Opaque origin blocked";
    let originHost: string;
    try {
      originHost = new URL(origin).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    } catch {
      return "Invalid Origin header";
    }
    const sameHost =
      originHost === host || (isLoopbackHostname(originHost) && isLoopbackHostname(host));
    if (!sameHost) {
      return `Cross-origin request from "${originHost}" blocked`;
    }
  }
  return null;
}

function safeTokenEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Tailscale's address ranges: CGNAT IPv4 100.64.0.0/10 and the tailnet IPv6 ULA fd7a:115c:a1e0::/48. */
const TAILSCALE_RANGES = new BlockList();
TAILSCALE_RANGES.addSubnet("100.64.0.0", 10, "ipv4");
TAILSCALE_RANGES.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");

/**
 * Returns true when `address` is a Tailscale node address: IPv4 in 100.64.0.0/10
 * (also as `::ffff:`-mapped IPv6) or IPv6 in fd7a:115c:a1e0::/48. Whitespace, case,
 * IPv6 brackets and zone ids are tolerated; anything that is not an IP is false.
 */
export function isTailscaleAddress(address?: string | null): boolean {
  let raw = address?.trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith("[") && raw.endsWith("]")) raw = raw.slice(1, -1);
  const zone = raw.indexOf("%");
  if (zone >= 0) raw = raw.slice(0, zone);
  const family = isIP(raw);
  if (family === 4) return TAILSCALE_RANGES.check(raw, "ipv4");
  if (family === 6) return TAILSCALE_RANGES.check(raw, "ipv6");
  return false;
}

/**
 * Returns true when the request carries the markers `tailscale serve` adds when it
 * proxies to the hub: a MagicDNS Host (`*.ts.net`) and an `X-Forwarded-For` whose
 * LAST entry (the hop the proxy appended) is a Tailscale address. Plain loopback
 * clients (curl to 127.0.0.1, the local browser) do not carry these.
 *
 * This only raises the bar against accidental or careless header injection: a
 * deliberate local process can still forge Host and X-Forwarded-For. `HUB_TOKEN`
 * is the hard guard against other processes on the same machine.
 */
export function cameThroughTailscaleServe(headers: Headers): boolean {
  const host = parseHostHeader(headers.get("host"));
  if (!host || isLoopbackHostname(host) || !host.endsWith(".ts.net")) return false;
  const forwardedFor = headers.get("x-forwarded-for");
  if (!forwardedFor) return false;
  const lastHop = forwardedFor.split(",").pop();
  return isTailscaleAddress(lastHop);
}

/**
 * Startup warnings for the auth setup. Tailscale identity alone only stops careless
 * header injection: without HUB_TOKEN, any local process could forge the
 * `tailscale serve` markers.
 */
export function authStartupWarnings(config: AuthConfig): string[] {
  const warnings: string[] = [];
  if (config.tailscaleAllowedUser?.trim() && config.trustTailscaleHeader !== false && !config.hubToken?.trim()) {
    warnings.push(
      "TAILSCALE_ALLOWED_USER is set without HUB_TOKEN: local processes on this machine are trusted (direct 127.0.0.1 access, and they could forge the tailscale serve headers). Set HUB_TOKEN to guard against that."
    );
  }
  return warnings;
}

/**
 * True when the request clearly came through a proxy (e.g. `tailscale serve`)
 * rather than directly from a local client.
 */
function looksProxied(headers: Headers): boolean {
  return Boolean(
    headers.get("x-forwarded-for") ||
      headers.get("x-forwarded-host") ||
      headers.get("tailscale-user-login") ||
      headers.get("tailscale-user-name")
  );
}

/**
 * Evaluates Tailscale identity headers (`Tailscale-User-Login`) and optional
 * `HUB_TOKEN` bearer/header authentication.
 *
 * `Tailscale-User-Login` is trusted only when ALL hold: the socket is loopback,
 * `trustTailscaleHeader` is not false, the user matches `tailscaleAllowedUser`, and
 * the request carries the `tailscale serve` markers (see `cameThroughTailscaleServe`).
 * A plain loopback request with the header (e.g. `curl -H 'Tailscale-User-Login: x'
 * http://127.0.0.1:3001`) is not authenticated by it; it can still pass via HUB_TOKEN.
 * A deliberate local process can forge all of these headers, so set HUB_TOKEN when
 * other local processes are not trusted.
 *
 * Without HUB_TOKEN, the hub is open to direct local clients (loopback socket +
 * loopback Host + not proxied), with or without TAILSCALE_ALLOWED_USER. Anything
 * arriving through `tailscale serve` is rejected unless it matches
 * TAILSCALE_ALLOWED_USER or carries HUB_TOKEN. With HUB_TOKEN set, every client
 * needs the token or the Tailscale identity.
 */
export function evaluateAuth(
  headers: Headers,
  remoteAddress: string | undefined,
  config: AuthConfig
): AuthIdentity | null {
  const allowedUser = config.tailscaleAllowedUser?.trim();
  const hubToken = config.hubToken?.trim();

  // Without HUB_TOKEN, direct local clients (the Mac app, Safari on this Mac) stay
  // open even when TAILSCALE_ALLOWED_USER is set: such a process could forge the
  // `tailscale serve` markers anyway, so refusing it only locks out the Mac app.
  // Proxied requests never take this path; they must match the Tailscale user.
  if (!hubToken) {
    const directLocal =
      isLoopbackAddress(remoteAddress) &&
      isLoopbackHostname(parseHostHeader(headers.get("host"))) &&
      !looksProxied(headers);
    if (directLocal) return { authenticated: true, authMethod: "open", user: "local" };
    if (!allowedUser) return null;
  }

  if (
    allowedUser &&
    config.trustTailscaleHeader !== false &&
    isLoopbackAddress(remoteAddress) &&
    cameThroughTailscaleServe(headers)
  ) {
    const tailscaleUser = headers.get("tailscale-user-login")?.trim();
    if (tailscaleUser && tailscaleUser.toLowerCase() === allowedUser.toLowerCase()) {
      return {
        authenticated: true,
        authMethod: "tailscale",
        user: tailscaleUser
      };
    }
  }

  if (hubToken) {
    const authHeader = headers.get("authorization")?.trim();
    const xHubToken = headers.get("x-hub-token")?.trim();
    const provided = authHeader?.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : xHubToken;

    if (provided && safeTokenEqual(provided, hubToken)) {
      return {
        authenticated: true,
        authMethod: "token",
        user: "token"
      };
    }
  }

  return null;
}
