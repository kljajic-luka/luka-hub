import { timingSafeEqual } from "node:crypto";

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
 * Evaluates Tailscale identity headers (`Tailscale-User-Login`) on loopback sockets
 * and optional `HUB_TOKEN` bearer/header authentication.
 *
 * With no auth configured, the hub is open ONLY to direct local clients
 * (loopback socket + loopback Host + not proxied). Anything arriving through
 * `tailscale serve` is rejected until TAILSCALE_ALLOWED_USER or HUB_TOKEN is set.
 */
export function evaluateAuth(
  headers: Headers,
  remoteAddress: string | undefined,
  config: AuthConfig
): AuthIdentity | null {
  const allowedUser = config.tailscaleAllowedUser?.trim();
  const hubToken = config.hubToken?.trim();

  if (!allowedUser && !hubToken) {
    const directLocal =
      isLoopbackAddress(remoteAddress) &&
      isLoopbackHostname(parseHostHeader(headers.get("host"))) &&
      !looksProxied(headers);
    return directLocal ? { authenticated: true, authMethod: "open", user: "local" } : null;
  }

  if (allowedUser && config.trustTailscaleHeader !== false && isLoopbackAddress(remoteAddress)) {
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
