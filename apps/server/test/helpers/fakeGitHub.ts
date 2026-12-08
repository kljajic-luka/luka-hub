import type { FetchLike } from "../../src/watch/github.js";

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A fake GitHub: routes by path, answers 304 when If-None-Match matches the route's ETag. */
export function fakeGitHub(routes: Record<string, { body: unknown; etag?: string; status?: number }>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const headers = init?.headers ?? {};
    calls.push({ url, headers });
    const pathAndQuery = url.replace("https://api.github.com", "");
    const route = routes[pathAndQuery];
    const respond = (status: number, body: unknown, etag?: string) => ({
      status,
      headers: { get: (n: string) => (n.toLowerCase() === "etag" ? (etag ?? null) : n.toLowerCase() === "x-ratelimit-remaining" ? "4999" : null) },
      json: async () => body,
      text: async () => JSON.stringify(body)
    });
    if (!route) return respond(404, { message: "Not Found" });
    if (route.etag && headers["If-None-Match"] === route.etag) return respond(304, null, route.etag);
    return respond(route.status ?? 200, route.body, route.etag);
  };
  return { fetch, calls };
}
