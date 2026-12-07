import { describe, expect, it } from "vitest";
import { authStartupWarnings, cameThroughTailscaleServe, evaluateAuth, isTailscaleAddress } from "../src/auth.js";

const USER = "kljajic-luka@github";
const SERVE_HOST = "mac-mini.tail1234.ts.net";
const TS_CONFIG = { tailscaleAllowedUser: USER };

function headers(init: Record<string, string>): Headers {
  return new Headers(init);
}

/** Headers as `tailscale serve` sends them to the hub on 127.0.0.1. */
function serveHeaders(overrides: Record<string, string> = {}): Headers {
  return headers({
    host: SERVE_HOST,
    "x-forwarded-for": "100.101.102.103",
    "tailscale-user-login": USER,
    ...overrides
  });
}

describe("isTailscaleAddress", () => {
  it("accepts the Tailscale IPv4 CGNAT range 100.64.0.0/10", () => {
    expect(isTailscaleAddress("100.64.0.1")).toBe(true);
    expect(isTailscaleAddress("100.127.255.255")).toBe(true);
    expect(isTailscaleAddress(" 100.101.102.103 ")).toBe(true);
    expect(isTailscaleAddress("100.63.255.255")).toBe(false);
    expect(isTailscaleAddress("100.128.0.1")).toBe(false);
    expect(isTailscaleAddress("127.0.0.1")).toBe(false);
    expect(isTailscaleAddress("192.168.1.10")).toBe(false);
  });

  it("accepts the Tailscale IPv6 range fd7a:115c:a1e0::/48 regardless of case", () => {
    expect(isTailscaleAddress("fd7a:115c:a1e0::1")).toBe(true);
    expect(isTailscaleAddress("FD7A:115C:A1E0:AB12:4843:CD96:6258:B240")).toBe(true);
    expect(isTailscaleAddress("[fd7a:115c:a1e0::1]")).toBe(true);
    expect(isTailscaleAddress("fd7a:115c:a1e1::1")).toBe(false);
    expect(isTailscaleAddress("::1")).toBe(false);
  });

  it("accepts ::ffff:-mapped Tailscale IPv4 and rejects mapped loopback", () => {
    expect(isTailscaleAddress("::ffff:100.64.0.1")).toBe(true);
    expect(isTailscaleAddress("::FFFF:100.100.1.2")).toBe(true);
    expect(isTailscaleAddress("::ffff:127.0.0.1")).toBe(false);
  });

  it("rejects empty and non-IP values", () => {
    expect(isTailscaleAddress(undefined)).toBe(false);
    expect(isTailscaleAddress("")).toBe(false);
    expect(isTailscaleAddress("unknown")).toBe(false);
    expect(isTailscaleAddress("100.64.0.1.evil")).toBe(false);
  });
});

describe("cameThroughTailscaleServe", () => {
  it("requires a *.ts.net Host and a Tailscale last X-Forwarded-For hop", () => {
    expect(cameThroughTailscaleServe(serveHeaders())).toBe(true);
    expect(cameThroughTailscaleServe(serveHeaders({ host: `${SERVE_HOST}:443` }))).toBe(true);
    expect(cameThroughTailscaleServe(serveHeaders({ host: "127.0.0.1:3001" }))).toBe(false);
    expect(cameThroughTailscaleServe(serveHeaders({ host: "evil.example" }))).toBe(false);
    expect(cameThroughTailscaleServe(serveHeaders({ "x-forwarded-for": "203.0.113.5" }))).toBe(false);
    expect(cameThroughTailscaleServe(headers({ host: SERVE_HOST }))).toBe(false);
  });

  it("uses only the last X-Forwarded-For entry", () => {
    expect(
      cameThroughTailscaleServe(serveHeaders({ "x-forwarded-for": "203.0.113.5, 100.64.0.7" }))
    ).toBe(true);
    expect(
      cameThroughTailscaleServe(serveHeaders({ "x-forwarded-for": "100.64.0.7, 203.0.113.5" }))
    ).toBe(false);
  });
});

describe("evaluateAuth", () => {
  it("authenticates a request marked by tailscale serve", () => {
    expect(evaluateAuth(serveHeaders(), "127.0.0.1", TS_CONFIG)).toEqual({
      authenticated: true,
      authMethod: "tailscale",
      user: USER
    });
    expect(evaluateAuth(serveHeaders(), "::1", TS_CONFIG)?.authMethod).toBe("tailscale");
  });

  it("rejects a plain loopback request carrying Tailscale-User-Login", () => {
    const plain = headers({ host: "127.0.0.1:3001", "tailscale-user-login": USER });
    expect(evaluateAuth(plain, "127.0.0.1", TS_CONFIG)).toBeNull();
  });

  it("rejects a *.ts.net Host when X-Forwarded-For is not a Tailscale address", () => {
    expect(
      evaluateAuth(serveHeaders({ "x-forwarded-for": "203.0.113.5" }), "127.0.0.1", TS_CONFIG)
    ).toBeNull();
    expect(
      evaluateAuth(serveHeaders({ "x-forwarded-for": "127.0.0.1" }), "127.0.0.1", TS_CONFIG)
    ).toBeNull();
  });

  it("rejects a Tailscale X-Forwarded-For with a loopback Host", () => {
    expect(evaluateAuth(serveHeaders({ host: "127.0.0.1:3001" }), "127.0.0.1", TS_CONFIG)).toBeNull();
    expect(evaluateAuth(serveHeaders({ host: "localhost:3001" }), "127.0.0.1", TS_CONFIG)).toBeNull();
  });

  it("uses the last X-Forwarded-For entry (the hop tailscale serve added)", () => {
    expect(
      evaluateAuth(
        serveHeaders({ "x-forwarded-for": "203.0.113.5, 100.64.0.7" }),
        "127.0.0.1",
        TS_CONFIG
      )?.authMethod
    ).toBe("tailscale");
    expect(
      evaluateAuth(
        serveHeaders({ "x-forwarded-for": "100.64.0.7,203.0.113.5" }),
        "127.0.0.1",
        TS_CONFIG
      )
    ).toBeNull();
  });

  it("accepts a Tailscale IPv6 (fd7a:115c:a1e0::/48) forwarded hop", () => {
    expect(
      evaluateAuth(serveHeaders({ "x-forwarded-for": "FD7A:115C:A1E0::42" }), "127.0.0.1", TS_CONFIG)
        ?.authMethod
    ).toBe("tailscale");
  });

  it("accepts a ::ffff:-mapped Tailscale IPv4 forwarded hop and mapped loopback socket", () => {
    expect(
      evaluateAuth(
        serveHeaders({ "x-forwarded-for": "::ffff:100.64.0.7" }),
        "::ffff:127.0.0.1",
        TS_CONFIG
      )?.authMethod
    ).toBe("tailscale");
  });

  it("rejects serve-marked headers on a non-loopback socket", () => {
    expect(evaluateAuth(serveHeaders(), "100.101.102.103", TS_CONFIG)).toBeNull();
    expect(evaluateAuth(serveHeaders(), "192.168.1.20", TS_CONFIG)).toBeNull();
    expect(evaluateAuth(serveHeaders(), undefined, TS_CONFIG)).toBeNull();
  });

  it("rejects a wrong or missing Tailscale user", () => {
    expect(
      evaluateAuth(serveHeaders({ "tailscale-user-login": "work-user@company" }), "127.0.0.1", TS_CONFIG)
    ).toBeNull();
    const noUser = headers({ host: SERVE_HOST, "x-forwarded-for": "100.64.0.7" });
    expect(evaluateAuth(noUser, "127.0.0.1", TS_CONFIG)).toBeNull();
  });

  it("matches the allowed user case-insensitively", () => {
    expect(
      evaluateAuth(serveHeaders({ "tailscale-user-login": "Kljajic-Luka@GitHub" }), "127.0.0.1", TS_CONFIG)
        ?.authMethod
    ).toBe("tailscale");
  });

  it("does not trust the header when trustTailscaleHeader is false", () => {
    expect(
      evaluateAuth(serveHeaders(), "127.0.0.1", { ...TS_CONFIG, trustTailscaleHeader: false })
    ).toBeNull();
  });

  it("still authenticates HUB_TOKEN, including plain loopback requests with a forged header", () => {
    const config = { ...TS_CONFIG, hubToken: "secret-token" };
    const bearer = headers({
      host: "127.0.0.1:3001",
      "tailscale-user-login": USER,
      authorization: "Bearer secret-token"
    });
    expect(evaluateAuth(bearer, "127.0.0.1", config)).toEqual({
      authenticated: true,
      authMethod: "token",
      user: "token"
    });
    const xHub = headers({ host: "127.0.0.1:3001", "x-hub-token": "secret-token" });
    expect(evaluateAuth(xHub, "127.0.0.1", { hubToken: "secret-token" })?.authMethod).toBe("token");
    const wrong = headers({ host: "127.0.0.1:3001", authorization: "Bearer nope" });
    expect(evaluateAuth(wrong, "127.0.0.1", config)).toBeNull();
  });

  it("keeps open mode for direct local clients only", () => {
    expect(evaluateAuth(headers({ host: "127.0.0.1:3001" }), "127.0.0.1", {})).toEqual({
      authenticated: true,
      authMethod: "open",
      user: "local"
    });
    expect(evaluateAuth(serveHeaders(), "127.0.0.1", {})).toBeNull();
  });

  it("keeps the Mac app (direct local) open when only TAILSCALE_ALLOWED_USER is set", () => {
    expect(evaluateAuth(headers({ host: "127.0.0.1:3001" }), "127.0.0.1", TS_CONFIG)).toEqual({
      authenticated: true,
      authMethod: "open",
      user: "local"
    });
    expect(evaluateAuth(headers({ host: "localhost:3001" }), "::1", TS_CONFIG)?.authMethod).toBe("open");
  });

  it("still refuses proxied or remote requests without the allowed Tailscale user", () => {
    expect(evaluateAuth(serveHeaders({ "tailscale-user-login": "someone@else" }), "127.0.0.1", TS_CONFIG)).toBeNull();
    expect(evaluateAuth(serveHeaders({ "tailscale-user-login": "" }), "127.0.0.1", TS_CONFIG)).toBeNull();
    // Loopback Host but carrying proxy headers: not "direct local".
    expect(
      evaluateAuth(headers({ host: "127.0.0.1:3001", "x-forwarded-for": "100.101.102.103" }), "127.0.0.1", TS_CONFIG)
    ).toBeNull();
    // Non-loopback socket (e.g. HOST=0.0.0.0 and a LAN client).
    expect(evaluateAuth(headers({ host: "127.0.0.1:3001" }), "192.168.1.20", TS_CONFIG)).toBeNull();
    expect(evaluateAuth(serveHeaders(), "127.0.0.1", TS_CONFIG)?.authMethod).toBe("tailscale");
  });

  it("ends open mode once HUB_TOKEN is set", () => {
    expect(evaluateAuth(headers({ host: "127.0.0.1:3001" }), "127.0.0.1", { hubToken: "secret" })).toBeNull();
    expect(
      evaluateAuth(headers({ host: "127.0.0.1:3001" }), "127.0.0.1", { ...TS_CONFIG, hubToken: "secret" })
    ).toBeNull();
  });
});

describe("authStartupWarnings", () => {
  it("warns when Tailscale identity is trusted without HUB_TOKEN", () => {
    expect(authStartupWarnings(TS_CONFIG)).toHaveLength(1);
  });

  it("is quiet with HUB_TOKEN, with the header trust off, or with no Tailscale user", () => {
    expect(authStartupWarnings({ ...TS_CONFIG, hubToken: "secret" })).toEqual([]);
    expect(authStartupWarnings({ ...TS_CONFIG, trustTailscaleHeader: false })).toEqual([]);
    expect(authStartupWarnings({})).toEqual([]);
  });
});
