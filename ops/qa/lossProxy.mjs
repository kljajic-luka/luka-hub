/* global URL, setTimeout, clearTimeout */
/**
 * Losing the Mac on purpose (iPhone audit M08, ADR 0073 F64). A proxy in front of a throwaway QA
 * hub that counts what reaches it and can refuse every connection, as a stopped hub does, while
 * `pauseHub`/`resumeHub` freeze the hub process itself (kill -STOP / -CONT). Only ever the
 * throwaway hub's own process: the pid comes from `bootHub`, never from a search.
 */
import http from "node:http";
import process from "node:process";

/** Freezes the throwaway hub: it accepts connections in the kernel and answers nothing. */
export function pauseHub(child) {
  if (!child?.pid || child.exitCode !== null) throw new Error("No throwaway hub to pause");
  process.kill(child.pid, "SIGSTOP");
}

export function resumeHub(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(child.pid, "SIGCONT");
  } catch {
    // Already gone: nothing to resume.
  }
}

/**
 * `upstream` is the QA hub's own authenticating URL. The proxy listens on one port for its whole
 * life, so the page keeps the same address across a refusal.
 */
export async function lossProxy(upstream) {
  let target = new URL(upstream);
  const counts = { chatPosts: 0, health: 0, requests: 0, refused: 0, dropped: 0 };
  // Chat sends whose answer is lost on the way back: the hub takes them, the page hears nothing.
  let dropChat = 0;
  let chatDelay = 0;
  const log = [];
  const sockets = new Set();
  let refusing = false;
  let gateway = 0;
  const server = http.createServer((req, res) => {
    counts.requests += 1;
    if (req.method === "POST" && req.url?.startsWith("/api/chat/stream")) counts.chatPosts += 1;
    if (req.url?.startsWith("/api/health")) counts.health += 1;
    log.push({ at: Date.now(), method: req.method, url: req.url?.split("?")[0] });
    // A gateway in front of a hub that is down (Tailscale serve, a reverse proxy) answers itself.
    if (gateway) {
      req.resume();
      return res.writeHead(gateway, { "content-type": "text/plain" }).end("Bad Gateway");
    }
    const chat = req.method === "POST" && req.url?.startsWith("/api/chat/stream");
    const send = () => {
      const forward = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers }, (response) => {
        if (chat && dropChat > 0) {
          dropChat -= 1;
          counts.dropped += 1;
          response.resume();
          return res.destroy();
        }
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
        response.on("error", () => res.destroy());
      });
      // A hub that is gone: the phone sees its connection drop, not an answer from this proxy.
      forward.on("error", () => res.destroy());
      res.once("close", () => { if (!res.writableFinished) forward.destroy(); });
      req.pipe(forward);
    };
    if (!(chat && chatDelay > 0)) return send();
    // A slow link: the chat send reaches the hub `chatDelay` ms late (the body waits, paused).
    // A send the page gave up on, or one held while the link went down, never reaches the hub.
    const timer = setTimeout(() => {
      res.off("close", cancel);
      if (res.destroyed || refusing) return res.destroy();
      if (gateway) {
        req.resume();
        return res.writeHead(gateway, { "content-type": "text/plain" }).end("Bad Gateway");
      }
      send();
    }, chatDelay);
    const cancel = () => clearTimeout(timer);
    res.once("close", cancel);
  });
  server.on("connection", (socket) => {
    if (refusing) return socket.destroy();
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    counts,
    log,
    /** Every open connection drops and new ones are refused (the port stops listening). */
    async refuse() {
      if (refusing) return;
      refusing = true;
      counts.refused += 1;
      await new Promise((resolve) => {
        server.close(() => resolve());
        for (const s of sockets) s.destroy();
      });
    },
    async open() {
      if (!refusing) return;
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => { server.off("error", reject); resolve(); });
      });
      refusing = false;
    },
    get refusing() { return refusing; },
    /** The next `n` chat sends reach the hub, and their answers never come back. */
    dropChatAnswers(n = 1) { dropChat = n; },
    /** Every chat send reaches the hub `ms` late (0 for at once): a 400 ms or a slow link. */
    delayChat(ms) { chatDelay = ms; },
    /** A relaunched hub answers on a new address: the page keeps this one. */
    retarget(url) { target = new URL(url); },
    /** Every request gets this status from the proxy itself (502 by default); 0 forwards again. */
    gateway(status = 502) { gateway = status; },
    close() {
      refusing = true;
      for (const s of sockets) s.destroy();
      server.close();
    }
  };
}
