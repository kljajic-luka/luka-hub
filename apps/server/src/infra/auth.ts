import { timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";

export interface AuthConfig {
  tailscaleAllowedUser?: string;
  trustTailscaleHeader?: boolean;
  hubToken?: string;
  tailscaleProxySecret?: string;
  /** In-process fixtures without a configured token. The daemon never enables this. */
  allowLocalFixture?: boolean;
}

export interface AuthIdentity {
  authenticated: boolean;
  authMethod: "tailscale" | "token" | "socket" | "open";
  user?: string;
}

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * Returns true only for loopback socket addresses.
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
  const authority = raw.match(/^(?:\[([^\]]+)\]|([^:[\]/\\?#@,\s]+))(?::\d+)?$/);
  if (!authority) return undefined;
  const [, ipv6, name] = authority;
  return ipv6 && isIP(ipv6) === 6 ? ipv6 : name;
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
export function checkRequestOrigin(
  headers: Headers,
  extraHosts: readonly string[] = [],
  method = "GET"
): string | null {
  const authority = headers.get("host");
  const host = parseHostHeader(authority);
  if (!isAllowedHostname(host, extraHosts)) {
    return `Host "${host ?? ""}" is not allowed (set HUB_ALLOWED_HOSTS to add one)`;
  }

  const fetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return "Cross-site request blocked";
  }

  const origin = headers.get("origin")?.trim();
  const requireSameOrigin = fetchSite === "same-site" && !["GET", "HEAD", "OPTIONS"].includes(method);
  if (requireSameOrigin && !origin) return "Same-site mutation requires a same-origin Origin header";
  if (origin) {
    if (origin === "null") return "Opaque origin blocked";
    let source: URL;
    try {
      source = new URL(origin);
    } catch {
      return "Invalid Origin header";
    }
    if (requireSameOrigin) {
      // Serve terminates HTTPS before forwarding to the daemon over HTTP.
      const scheme = cameThroughTailscaleServe(headers) ? "https" : "http";
      if (!/^https?:\/\/[^/\\?#@\s]+$/i.test(origin) ||
          !authority || /[/\\?#@\s]/.test(authority) ||
          source.origin !== URL.parse(`${scheme}://${authority}`)?.origin) {
        return "Same-site mutation requires a same-origin Origin header";
      }
    }
    const originHost = source.hostname.replace(/^\[|\]$/g, "").toLowerCase();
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

function normalizeAddress(address?: string | null): string | undefined {
  let raw = address?.trim().toLowerCase();
  if (!raw) return undefined;
  if (raw.startsWith("[") && raw.endsWith("]")) raw = raw.slice(1, -1);
  const zone = raw.indexOf("%");
  if (zone >= 0) raw = raw.slice(0, zone);
  return raw;
}

/**
 * Returns true when `address` is a Tailscale node address: IPv4 in 100.64.0.0/10
 * (also as `::ffff:`-mapped IPv6) or IPv6 in fd7a:115c:a1e0::/48. Whitespace, case,
 * IPv6 brackets and zone ids are tolerated; anything that is not an IP is false.
 */
export function isTailscaleAddress(address?: string | null): boolean {
  const ip = normalizeAddress(address);
  if (!ip) return false;
  const family = isIP(ip);
  if (family === 4) return TAILSCALE_RANGES.check(ip, "ipv4");
  if (family === 6) return TAILSCALE_RANGES.check(ip, "ipv6");
  return false;
}

/** The final forwarded hop and MagicDNS Host are routing markers. */
function tailscaleForwardedAddress(headers: Headers): string | undefined {
  if (!parseHostHeader(headers.get("host"))?.endsWith(".ts.net")) return undefined;
  const hop = normalizeAddress(headers.get("x-forwarded-for")?.split(",").pop());
  return isTailscaleAddress(hop) ? hop : undefined;
}

export function cameThroughTailscaleServe(headers: Headers): boolean {
  return tailscaleForwardedAddress(headers) !== undefined;
}

export function tailscaleCandidate(
  headers: Headers,
  remoteAddress: string | undefined,
  config: AuthConfig
): { address: string; identity: AuthIdentity } | undefined {
  const allowedUser = config.tailscaleAllowedUser?.trim();
  if (!allowedUser || config.trustTailscaleHeader !== true || !isLoopbackAddress(remoteAddress)) return;
  const user = headers.get("tailscale-user-login")?.trim();
  if (user?.toLowerCase() !== allowedUser.toLowerCase()) return;
  const address = tailscaleForwardedAddress(headers);
  if (address) return { address, identity: { authenticated: true, authMethod: "tailscale", user } };
}

function looksProxied(headers: Headers): boolean {
  return Boolean(
    headers.get("forwarded") ||
      headers.get("x-forwarded-for") ||
      headers.get("x-forwarded-host") ||
      headers.get("x-hub-tailscale-proxy-secret") ||
      headers.get("tailscale-user-login") ||
      headers.get("tailscale-user-name")
  );
}

export function evaluateAuth(
  headers: Headers,
  remoteAddress: string | undefined,
  config: AuthConfig,
  privateSocket = false
): AuthIdentity | null {
  const hubToken = config.hubToken?.trim();
  const authHeader = headers.get("authorization")?.trim();
  const provided = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : headers.get("x-hub-token")?.trim();
  if (hubToken && provided && safeTokenEqual(provided, hubToken)) {
    return { authenticated: true, authMethod: "token", user: "token" };
  }

  const proxySecret = headers.get("x-hub-tailscale-proxy-secret");
  if (proxySecret && config.tailscaleProxySecret && safeTokenEqual(proxySecret, config.tailscaleProxySecret)) {
    return tailscaleCandidate(headers, remoteAddress, config)?.identity ?? null;
  }

  const directLocal = isLoopbackHostname(parseHostHeader(headers.get("host"))) && !looksProxied(headers);
  if (privateSocket && directLocal) {
    return { authenticated: true, authMethod: "socket", user: "local" };
  }
  if (!hubToken && config.allowLocalFixture && directLocal && isLoopbackAddress(remoteAddress)) {
    return { authenticated: true, authMethod: "open", user: "local" };
  }
  return null;
}
